// Exhaustive wire-surface registry and forward-tolerance guard between the
// runner (runner/src/) and the desktop app (desktop/). Keeps persisted/transient
// events, all registered JSON-RPC methods, caller-gate classifications, server
// notifications, and unknown-field/unknown-event tolerance locked by CI so
// prose protocol tables cannot silently drift.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PERSISTED_TYPES, TRANSIENT_TYPES, type PersistedEvent, type ThreadSummary } from '../../src/protocol.ts';
import { THREAD_METHODS } from '../../src/rpc.ts';
import { GATED_READS } from '../../src/rpc-gate.ts';
import { toMessageDoc } from '../../src/sync.ts';
import { EventLog } from '../../src/store.ts';
import { openCardEvents } from '../../src/open-cards.ts';
import { historyItems } from '../../src/handoff-history.ts';
import { appliedChanges } from '../../src/undo-edits.ts';
import { emptyHighlights, observe } from '../../src/highlights.ts';
import { formatThread, lastTurns } from '../../src/tb-dev.ts';
import { takenEndTurn, turnReply } from '../../src/needs.ts';
import { imagesInEvent } from '../../src/share-images.ts';
import { CHECKED_PERSISTED_TYPES, CHECKED_TRANSIENT_TYPES } from '../helpers/protocol-check.ts';
import { tmpDir } from '../helpers/tmp.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const DESKTOP_DIR = path.join(ROOT, 'desktop');
const HAS_DESKTOP = fs.existsSync(path.join(DESKTOP_DIR, 'core/src'));

function read(rel: string): string {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

function walkFiles(dir: string, ext: string, out: string[] = []): string[] {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, ext, out);
    else if (entry.name.endsWith(ext)) out.push(full);
  }
  return out;
}

function stripRustTests(src: string): string {
  const idx = src.indexOf('#[cfg(test)]');
  return idx === -1 ? src : src.slice(0, idx);
}

/** Collect every JSON-RPC method string registered anywhere in the runner. */
function registeredRpcMethods(): Set<string> {
  const methods = new Set<string>(THREAD_METHODS);

  const rpcSrc = read('runner/src/rpc.ts');
  for (const m of rpcSrc.matchAll(/case '([a-zA-Z0-9_.]+)':/g)) methods.add(m[1]!);
  for (const m of rpcSrc.matchAll(/msg\?\.method === '([a-zA-Z0-9_.]+)'/g)) methods.add(m[1]!);
  for (const m of rpcSrc.matchAll(/if \(method === '([a-zA-Z0-9_.]+)'/g)) methods.add(m[1]!);

  const mainSrc = read('runner/src/main.ts');
  for (const m of mainSrc.matchAll(/methods\['([a-zA-Z0-9_.]+)'\]\s*=/g)) methods.add(m[1]!);

  const drainStart = mainSrc.indexOf('drainServer = new RpcServer(');
  const drainEnd = mainSrc.indexOf('const { port: drainPort }', drainStart);
  assert.ok(drainStart !== -1 && drainEnd !== -1, 'could not locate drainServer registration in runner/src/main.ts');
  const drainBlock = mainSrc.slice(drainStart, drainEnd);
  for (const m of drainBlock.matchAll(/'([a-zA-Z0-9_]+\.[a-zA-Z0-9_]+)'\s*:/g)) methods.add(m[1]!);

  // Every *Methods() factory called in runner/src/main.ts
  const factories = new Set([...mainSrc.matchAll(/\b(\w+Methods)\(/g)].map((m) => m[1]!));
  assert.ok(factories.size >= 15, `expected >= 15 *Methods() factories in main.ts, found ${factories.size}`);

  const srcDir = path.join(ROOT, 'runner/src');
  const foundFactories = new Set<string>();
  for (const file of fs.readdirSync(srcDir).filter((f) => f.endsWith('.ts'))) {
    const src = fs.readFileSync(path.join(srcDir, file), 'utf8');
    for (const fn of factories) {
      const idx = src.indexOf(`export function ${fn}(`);
      if (idx === -1) continue;
      foundFactories.add(fn);
      const rest = src.slice(idx);
      const end = rest.indexOf('\n}\n');
      const body = end === -1 ? rest : rest.slice(0, end + 2);
      for (const m of body.matchAll(/['"]([a-zA-Z0-9_]+\.[a-zA-Z0-9_]+)['"]\s*:/g)) {
        methods.add(m[1]!);
      }
    }
  }
  const missingFactories = [...factories].filter((f) => !foundFactories.has(f));
  assert.deepEqual(missingFactories, [], 'every *Methods() called in main.ts should be located in runner/src/*.ts');

  return methods;
}

/** Collect every RPC method explicitly handled or prefix-matched in rpc-gate.ts. */
function rpcGateRules(): { explicit: Set<string>; prefixes: string[] } {
  const src = read('runner/src/rpc-gate.ts');
  const explicit = new Set<string>(GATED_READS);

  const coordStart = src.indexOf('USER_COORDINATOR_ACTIONS');
  const coordEnd = src.indexOf(']);', coordStart);
  assert.ok(coordStart !== -1 && coordEnd !== -1, 'could not locate USER_COORDINATOR_ACTIONS in rpc-gate.ts');
  for (const m of src.slice(coordStart, coordEnd).matchAll(/'([a-zA-Z0-9_.]+)'/g)) explicit.add(m[1]!);

  for (const m of src.matchAll(/method === '([a-zA-Z0-9_.]+)'/g)) explicit.add(m[1]!);
  for (const m of src.matchAll(/case '([a-zA-Z0-9_.]+)':/g)) explicit.add(m[1]!);

  const prefixes = [...src.matchAll(/method\.startsWith\('([a-zA-Z0-9_.]+)'\)/g)].map((m) => m[1]!);
  return { explicit, prefixes };
}

/** Collect every JSON-RPC method string called from desktop Rust crates (non-test). */
function desktopRpcCalls(): Map<string, string[]> {
  const calls = new Map<string, string[]>();
  const add = (method: string, rel: string) => {
    const list = calls.get(method) ?? [];
    list.push(rel);
    calls.set(method, list);
  };
  // Scan client, core, dock, gpui (desktop/web only uses CDP calls like Runtime.evaluate).
  for (const crate of ['client', 'core', 'dock', 'gpui']) {
    for (const file of walkFiles(path.join(DESKTOP_DIR, crate, 'src'), '.rs')) {
      const src = stripRustTests(fs.readFileSync(file, 'utf8'));
      const rel = path.relative(ROOT, file);
      const patterns = [
        /\bcall(?:_action|_through_restart|_in_restart_order(?:_at)?)?\s*\(\s*(?:[^,"()]+,\s*)*"([a-z][a-zA-Z0-9_]*(?:\.[a-zA-Z0-9_]+)?)"/g,
        /\brequest\s*\(\s*"([a-z][a-zA-Z0-9_]*\.[a-zA-Z0-9_]+)"/g,
      ];
      for (const re of patterns) {
        for (const m of src.matchAll(re)) add(m[1]!, rel);
      }
      // Also catch coordinator RPC method tables like `("coordinators.markTaskDone", ...)`.
      for (const m of src.matchAll(/"(coordinators\.[a-zA-Z0-9_]+)"/g)) {
        if (m[1] !== 'coordinators.updated') add(m[1]!, rel);
      }
    }
  }
  return calls;
}

// Persisted events intentionally only used on the runner (currently none:
// desktop/core/src/reducer/event.rs decodes all 23 persisted event types).
const RUNNER_ONLY_EVENTS = new Set<string>([]);

// Pre-auth handshake RPC handled before CallerGate runs (rpc.ts onAuthMessage).
const PRE_AUTH_METHODS = new Set<string>(['auth.prove']);

// Methods not explicitly listed in rpc-gate.ts: CallerGate default-refuses them
// below Full access (rpc-gate.ts:353), so limited thread keys can never call
// them; owner clients (desktop app, tb outside threads) and Full-access callers
// reach them unless explicitly gated above.
const OWNER_ONLY_METHODS = new Set<string>([
  'accounts.findWork',
  'accounts.recheck',
  'accounts.useReset',
  'actions.run',
  'approvals.respond',
  'archive.read',
  'archive.search',
  'buttons.press',
  'clis.check',
  'clis.setPolicy',
  'clis.update',
  'devices.list',
  'devices.pair',
  'devices.revoke',
  'files.list',
  'files.read',
  'folders.commands',
  'github.pr',
  'github.prAct',
  'github.prFiles',
  'github.prStates',
  'github.prStatus',
  'instructions.set',
  'librarian.run',
  'librarian.update',
  'memoryVault.dream',
  'memoryVault.read',
  'memoryVault.status',
  'models.run',
  'panels.convexDeployments',
  'panels.convexKey',
  'panels.convexLogin',
  'panels.render',
  'panels.toggle',
  'patches.trust',
  'patches.untrust',
  'plans.approve',
  'pools.save',
  'projects.create',
  'projects.delete',
  'projects.merge',
  'projects.setIcon',
  'projects.update',
  'recipes.add',
  'recipes.create',
  'recipes.get',
  'recipes.link',
  'recipes.list',
  'recipes.remove',
  'recipes.setOn',
  'remoteThreads.logins',
  'requests.answer',
  'requests.get',
  'reviews.cancel',
  'reviews.create',
  'reviews.respond',
  'reviews.save',
  'runner.profile',
  'runner.restart',
  'runners.setOrder',
  'runners.sharedLogins',
  'secrets.answer',
  'settings.update',
  'starredModels.set',
  'swiftChanges.dismiss',
  'swiftChanges.list',
  'swiftChanges.port',
  'tasks.create',
  'tasks.list',
  'tasks.update',
  'threads.delete',
  'threads.edit',
  'threads.explain',
  'threads.heldBody',
  'threads.hibernateWhen',
  'threads.markSeen',
  'threads.move',
  'threads.moveCancel',
  'threads.movePreview',
  'threads.panelShown',
  'threads.removeHighlight',
  'threads.retitle',
  'threads.samples',
  'threads.share',
  'threads.tickAsk',
  'upstream.check',
  'upstream.publish',
  'usage.refresh',
  'userPrefs.set',
]);

// Notifications sent only between a draining runner and the primary runner.
const RUNNER_ONLY_NOTIFICATIONS = new Set<string>(['drain.handedOver', 'drain.projectWait', 'drain.usage']);

test('(a) protocol-check.ts covers 100% of PERSISTED_TYPES and TRANSIENT_TYPES in protocol.ts', () => {
  assert.deepEqual([...CHECKED_PERSISTED_TYPES].sort(), [...PERSISTED_TYPES].sort(), 'protocol-check.ts PERSISTED must match protocol.ts PERSISTED_TYPES');
  assert.deepEqual([...CHECKED_TRANSIENT_TYPES].sort(), [...TRANSIENT_TYPES].sort(), 'protocol-check.ts TRANSIENT must match protocol.ts TRANSIENT_TYPES');

  // Verify protocol.ts EventBody union variants match PERSISTED_TYPES exactly.
  const protoSrc = read('runner/src/protocol.ts');
  const start = protoSrc.indexOf('export type EventBody =');
  const end = protoSrc.indexOf('\n\n', start);
  assert.ok(start !== -1 && end !== -1, 'could not locate EventBody union in runner/src/protocol.ts');
  const unionTypes = [...protoSrc.slice(start, end).matchAll(/type:\s*'([a-zA-Z0-9_.]+)'/g)].map((m) => m[1]!);
  assert.deepEqual(unionTypes.sort(), [...PERSISTED_TYPES].sort(), 'EventBody union types must match PERSISTED_TYPES');
});

test('(a) every persisted and transient event type is decoded in desktop/core/src/reducer/event.rs (or listed runner-only)', { skip: !HAS_DESKTOP && 'no desktop/ in this copy' }, () => {
  const eventRs = read('desktop/core/src/reducer/event.rs');
  const start = eventRs.indexOf('fn decode_payload(');
  const end = eventRs.indexOf('\n}\n', start);
  assert.ok(start !== -1 && end !== -1, 'could not locate decode_payload in desktop/core/src/reducer/event.rs');
  const body = eventRs.slice(start, end);

  const decoded = new Set<string>([...body.matchAll(/^\s+"([a-zA-Z0-9_.]+)"\s*=>/gm)].map((m) => m[1]!));
  assert.ok(decoded.size >= 20, `expected >= 20 decoded event match arms in event.rs, got ${decoded.size}`);
  assert.match(body, /_\s*=>\s*EventPayload::Unknown/, 'decode_payload must keep a wildcard fallback to EventPayload::Unknown');

  const missingPersisted = [...PERSISTED_TYPES].filter((t) => !decoded.has(t) && !RUNNER_ONLY_EVENTS.has(t));
  assert.deepEqual(missingPersisted, [], 'every persisted event type must be decoded in desktop/core/src/reducer/event.rs or listed in RUNNER_ONLY_EVENTS');

  const missingTransient = [...TRANSIENT_TYPES].filter((t) => !decoded.has(t));
  assert.deepEqual(missingTransient, [], 'every transient event type must be decoded in desktop/core/src/reducer/event.rs');

  const knownAll = new Set([...PERSISTED_TYPES, ...TRANSIENT_TYPES]);
  const staleDecoded = [...decoded].filter((t) => !knownAll.has(t));
  assert.deepEqual(staleDecoded, [], 'desktop/core/src/reducer/event.rs decodes event types absent from protocol.ts');
});

test('(b) every registered RPC method is categorized in rpc-gate.ts, pre-auth, drain, or owner-only', () => {
  const registered = registeredRpcMethods();
  assert.ok(registered.size >= 150, `expected >= 150 registered RPC methods, found ${registered.size}`);

  const { explicit, prefixes } = rpcGateRules();
  const inGate = (m: string) => explicit.has(m) || prefixes.some((p) => m.startsWith(p));

  const uncategorized: string[] = [];
  for (const method of [...registered].sort()) {
    if (inGate(method)) continue;
    if (PRE_AUTH_METHODS.has(method)) continue;
    if (method.startsWith('drain.')) continue;
    if (OWNER_ONLY_METHODS.has(method)) continue;
    uncategorized.push(method);
  }
  assert.deepEqual(
    uncategorized,
    [],
    'every new RPC method must either be explicitly handled in runner/src/rpc-gate.ts or categorized in PRE_AUTH_METHODS / drain.* / OWNER_ONLY_METHODS',
  );

  // Bidirectional hygiene: ensure no stale/removed or misclassified method sits in OWNER_ONLY_METHODS or PRE_AUTH_METHODS.
  const staleOwnerOnly = [...OWNER_ONLY_METHODS].filter((m) => !registered.has(m));
  assert.deepEqual(staleOwnerOnly, [], 'OWNER_ONLY_METHODS contains methods no longer registered by the runner');
  const overlappingOwnerOnly = [...OWNER_ONLY_METHODS].filter((m) => inGate(m) || m.startsWith('drain.') || PRE_AUTH_METHODS.has(m));
  assert.deepEqual(overlappingOwnerOnly, [], 'OWNER_ONLY_METHODS overlaps with rpc-gate.ts, drain.*, or PRE_AUTH_METHODS');
  const stalePreAuth = [...PRE_AUTH_METHODS].filter((m) => !registered.has(m));
  assert.deepEqual(stalePreAuth, [], 'PRE_AUTH_METHODS contains methods no longer registered by the runner');
  const staleGatedReads = [...GATED_READS].filter((m) => !registered.has(m));
  assert.deepEqual(staleGatedReads, [], 'rpc-gate.ts GATED_READS contains methods no longer registered by the runner');
});

test('(b) every JSON-RPC method called from desktop Rust exists in the runner registry', { skip: !HAS_DESKTOP && 'no desktop/ in this copy' }, () => {
  const registered = registeredRpcMethods();
  const calls = desktopRpcCalls();
  assert.ok(calls.size >= 70, `expected >= 70 distinct desktop RPC call methods, found ${calls.size}`);

  const missing: string[] = [];
  for (const [method, files] of [...calls.entries()].sort()) {
    if (!registered.has(method)) missing.push(`${method} (${files[0]})`);
  }
  assert.deepEqual(missing, [], 'desktop Rust calls JSON-RPC methods that are not registered in the runner');
});

test('(c) every runner Notification is handled or tolerated by desktop', { skip: !HAS_DESKTOP && 'no desktop/ in this copy' }, () => {
  const runnerSrc = read('runner/src/runner.ts');
  const nStart = runnerSrc.indexOf('export type Notification =');
  const nEnd = runnerSrc.indexOf(';\n', nStart);
  assert.ok(nStart !== -1 && nEnd !== -1, 'could not locate Notification union in runner/src/runner.ts');
  const runnerNotifications = [...runnerSrc.slice(nStart, nEnd).matchAll(/method:\s*'([a-zA-Z0-9_.]+)'/g)].map((m) => m[1]!);
  assert.ok(runnerNotifications.length >= 25, `expected >= 25 notifications in runner.ts, found ${runnerNotifications.length}`);

  // Also verify auth.challenge from rpc.ts is handled by desktop/client/src/runner.rs.
  const rpcSrc = read('runner/src/rpc.ts');
  assert.match(rpcSrc, /method:\s*'auth\.challenge'/);
  const clientRunnerRs = read('desktop/client/src/runner.rs');
  assert.match(clientRunnerRs, /"auth\.challenge"/, 'desktop/client/src/runner.rs must handle auth.challenge');

  const appRs = read('desktop/gpui/src/app.rs');
  const noteStart = appRs.indexOf('Seen::Note(method, params) => match method.as_str() {');
  const noteWildcard = appRs.indexOf('\n                _ =>', noteStart);
  assert.ok(noteStart !== -1 && noteWildcard !== -1, 'desktop/gpui/src/app.rs must match Seen::Note with a wildcard `_ =>` fallback');
  const noteBlock = appRs.slice(noteStart, noteWildcard);
  const desktopHandled = new Set<string>([...noteBlock.matchAll(/"([a-zA-Z0-9_]+\.[a-zA-Z0-9_]+)"\s*=>/g)].map((m) => m[1]!));

  const unhandled = runnerNotifications.filter((n) => !desktopHandled.has(n) && !RUNNER_ONLY_NOTIFICATIONS.has(n));
  assert.deepEqual(unhandled, [], 'every runner Notification must be handled in desktop/gpui/src/app.rs or listed in RUNNER_ONLY_NOTIFICATIONS');

  const runnerSet = new Set(runnerNotifications);
  const staleDesktop = [...desktopHandled].filter((n) => !runnerSet.has(n));
  assert.deepEqual(staleDesktop, [], 'desktop/gpui/src/app.rs handles notification names absent from runner/src/runner.ts');
  const staleRunnerOnly = [...RUNNER_ONLY_NOTIFICATIONS].filter((n) => !runnerSet.has(n));
  assert.deepEqual(staleRunnerOnly, [], 'RUNNER_ONLY_NOTIFICATIONS contains names absent from runner/src/runner.ts');
});

test('(c) runner sync and event utilities tolerate unknown event types and unknown JSON fields', () => {
  const ts = '2026-12-10T00:00:00.000Z';
  const threadId = 'th-forward-compat';

  // Synthetic future event type + extra unknown JSON properties on both unknown and known events.
  const futureEvent = {
    seq: 1,
    ts,
    threadId,
    type: 'future.unknown',
    extra: 1,
    nestedFuture: { flag: true },
  } as unknown as PersistedEvent;

  const userWithExtras = {
    seq: 2,
    ts,
    threadId,
    turnId: 'turn-1',
    type: 'user.message',
    text: 'Hello from a newer client',
    images: [],
    futureField: { nested: true },
    unknownFlag: 42,
  } as unknown as PersistedEvent;

  const assistantWithExtras = {
    seq: 3,
    ts,
    threadId,
    turnId: 'turn-1',
    type: 'assistant.text',
    itemId: 'item-1',
    text: 'Reply with extra metadata',
    futureMetadata: ['a', 'b'],
  } as unknown as PersistedEvent;

  const events: PersistedEvent[] = [futureEvent, userWithExtras, assistantWithExtras];

  // 1. Store EventLog round-trip with unknown event types and extra fields.
  const dir = tmpDir();
  const logFile = path.join(dir, 'events.ndjson');
  fs.writeFileSync(logFile, events.map((e) => JSON.stringify(e)).join('\n') + '\n', 'utf8');
  const log = new EventLog(logFile);
  const loaded = log.read(1, 10);
  assert.equal(loaded.length, 3);
  assert.equal((loaded[0] as unknown as { type: string; extra: number }).type, 'future.unknown');
  assert.equal((loaded[0] as unknown as { extra: number }).extra, 1);

  // 2. Convex sync message conversion ignores unknown event types and strips unknown fields on known ones.
  assert.equal(toMessageDoc(threadId, futureEvent), undefined);
  const userDoc = toMessageDoc(threadId, userWithExtras);
  assert.ok(userDoc);
  assert.equal(userDoc.role, 'user');
  assert.equal(userDoc.text, 'Hello from a newer client');
  assert.equal('futureField' in userDoc, false);
  const assistantDoc = toMessageDoc(threadId, assistantWithExtras);
  assert.ok(assistantDoc);
  assert.equal(assistantDoc.role, 'assistant');
  assert.equal('futureMetadata' in assistantDoc, false);

  // 3. Open cards, handoff history, undo edits, highlights, needs, share images, and tb formatters tolerate them.
  assert.deepEqual(openCardEvents(loaded), []);
  const items = historyItems(loaded);
  assert.equal(items.length, 2);
  assert.deepEqual(appliedChanges(loaded), []);

  const hl = emptyHighlights();
  assert.equal(observe(hl, loaded, { cwd: dir, exists: () => false }), true);
  assert.equal(hl.seq, 3);

  assert.equal(takenEndTurn(loaded), undefined);
  assert.equal(turnReply(loaded).replied, true);
  assert.equal(turnReply(loaded).landed, false);
  assert.deepEqual(imagesInEvent(futureEvent), []);
  assert.deepEqual(imagesInEvent(userWithExtras), []);

  const tailed = lastTurns(loaded, 1);
  assert.ok(tailed.events.length >= 2);
  const summary: ThreadSummary = {
    id: threadId,
    title: 'Forward compat',
    cwd: dir,
    accountId: 'claude-1',
    provider: 'claude',
    permissionMode: 'full',
    status: 'idle',
    live: false,
    needsYou: false,
    createdAt: ts,
    updatedAt: ts,
    lastActivityAt: ts,
    preview: 'Reply with extra metadata',
    lastSeq: 3,
    lastSeenSeq: 3,
  };
  const formatted = formatThread(summary, loaded);
  assert.match(formatted, /Hello from a newer client/);
  assert.match(formatted, /Reply with extra metadata/);
});
