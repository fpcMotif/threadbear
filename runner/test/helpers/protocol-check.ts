// Checks events and summaries against runner/src/protocol.ts (docs/protocol.md).
// Used by the unit tests and the real end-to-end suite, so both hold the runner
// to the same contract the app is built against.
import path from 'node:path';
import {
  ARCHIVE_VERDICTS,
  CLI_POLICIES,
  EFFORT_LEVELS,
  PERMISSION_MODES,
  PERSISTED_TYPES,
  PROVIDERS,
  TRANSIENT_TYPES,
  type Account,
  type Action,
  type CliStatus,
  type DeltaType,
  type EventBody,
  type Hook,
  type OpenAsk,
  type Panel,
  type PanelRequest,
  type PatchInfo,
  type Subagent,
  type ThreadProject,
  type ThreadSummary,
  type TurnErrorKind,
} from '../../src/protocol.ts';
import { WAIT_STATES } from '../../src/wait-state.ts';

type Obj = Record<string, any>;

const TOOL_KINDS = ['command', 'read', 'edit', 'write', 'search', 'web', 'mcp', 'task', 'todo', 'image', 'other'];
const STATUSES = ['idle', 'starting', 'running', 'waiting', 'error', 'stopped'];
const EFFORTS: readonly string[] = EFFORT_LEVELS;
const PROVIDER_LIST: readonly string[] = PROVIDERS;
const PERMISSION_MODE_LIST: readonly string[] = PERMISSION_MODES;
const ARCHIVE_VERDICT_LIST: readonly string[] = ARCHIVE_VERDICTS;
const CLI_POLICY_LIST: readonly string[] = CLI_POLICIES;
const ERROR_KIND_SET: Record<TurnErrorKind, true> = { usageLimit: true, contextWindow: true, auth: true, network: true };
const WINDOW_KINDS = ['five_hour', 'weekly', 'weekly_model', 'daily', 'monthly', 'allowance', 'other'];
const BACKGROUND_KINDS = ['agent', 'shell', 'monitor', 'other'];
const MESSAGE_ORIGINS = ['runner', 'schedule', 'phone'];
const STARTED_BY_KINDS = ['tool', 'thread', 'schedule', 'librarian', 'runner'];
const REVIEW_SEVERITIES = ['high', 'medium', 'low'];
const REVIEW_OUTCOMES = ['fixed', 'disputed', 'left', 'parked'];

function isStr(v: unknown): v is string {
  return typeof v === 'string';
}
function isNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}
function isObj(v: unknown): v is Obj {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}
function isIso(v: unknown): boolean {
  return isStr(v) && !Number.isNaN(Date.parse(v)) && v.endsWith('Z');
}
function isOptTrue(v: unknown): boolean {
  return v === undefined || v === true;
}
function isOptStr(v: unknown): boolean {
  return v === undefined || isStr(v);
}
function isOptIso(v: unknown): boolean {
  return v === undefined || isIso(v);
}
function isOptBool(v: unknown): boolean {
  return v === undefined || typeof v === 'boolean';
}
function isOptNum(v: unknown): boolean {
  return v === undefined || isNum(v);
}
// turn.completed's usage: token counts by name (Claude's and Codex's differ).
function isTokenCounts(v: unknown): boolean {
  return isObj(v) && Object.values(v).every(isNum);
}
function isImageRef(v: unknown): boolean {
  return (
    isObj(v) &&
    isStr(v.path) &&
    path.isAbsolute(v.path) &&
    isStr(v.mediaType) &&
    isOptNum(v.width) &&
    isOptNum(v.height)
  );
}
function isMarkBox(v: unknown): boolean {
  return Array.isArray(v) && v.length === 4 && v.every(isNum);
}
function isAgentMark(v: unknown): boolean {
  return (
    isObj(v) &&
    ['circle', 'underline', 'highlight', 'arrow'].includes(v.kind) &&
    isMarkBox(v.box) &&
    isOptStr(v.note) &&
    (v.ink === undefined || ['yellow', 'green', 'rose'].includes(v.ink))
  );
}
function isReviewUserMark(v: unknown): boolean {
  return (
    isObj(v) &&
    isNum(v.n) &&
    ['circle', 'highlight', 'pin'].includes(v.kind) &&
    isStr(v.optionId) &&
    isNum(v.shot) &&
    isMarkBox(v.box) &&
    (v.path === undefined || (Array.isArray(v.path) && v.path.every((pt: unknown) => Array.isArray(pt) && pt.length === 2 && isNum(pt[0]) && isNum(pt[1])))) &&
    (v.image === undefined || isImageRef(v.image))
  );
}
function isReviewDraft(v: unknown): boolean {
  return (
    isObj(v) &&
    isOptStr(v.pickedId) &&
    (v.pickedIds === undefined || (Array.isArray(v.pickedIds) && v.pickedIds.every(isStr))) &&
    isObj(v.notes) &&
    Object.values(v.notes).every(isStr) &&
    isOptStr(v.reply) &&
    (v.images === undefined || (Array.isArray(v.images) && v.images.every(isImageRef))) &&
    isOptTrue(v.none) &&
    (v.marks === undefined || (Array.isArray(v.marks) && v.marks.every(isReviewUserMark)))
  );
}
function isReviewShot(v: unknown): boolean {
  return (
    isObj(v) &&
    isOptStr(v.title) &&
    isOptStr(v.note) &&
    isImageRef(v.image) &&
    (v.media === undefined || isImageRef(v.media)) &&
    (v.marks === undefined || (Array.isArray(v.marks) && v.marks.every(isAgentMark)))
  );
}
function isDesignReview(v: unknown): boolean {
  return (
    isObj(v) &&
    isStr(v.id) &&
    isStr(v.title) &&
    isOptStr(v.note) &&
    isOptStr(v.recommended) &&
    Array.isArray(v.options) &&
    v.options.every(
      (o: unknown) =>
        isObj(o) &&
        isStr(o.id) &&
        isStr(o.title) &&
        isOptStr(o.note) &&
        isOptBool(o.reference) &&
        isImageRef(o.image) &&
        (o.shots === undefined || (Array.isArray(o.shots) && o.shots.every(isReviewShot))) &&
        isOptStr(o.url),
    ) &&
    ['pending', 'answered', 'cancelled', 'superseded'].includes(v.status) &&
    isNum(v.revision) &&
    isIso(v.createdAt) &&
    isIso(v.updatedAt) &&
    isReviewDraft(v.draft) &&
    (v.response === undefined || isReviewDraft(v.response)) &&
    isOptStr(v.replyTurnId)
  );
}
function isReplyButton(v: unknown): boolean {
  if (!isObj(v) || !isStr(v.id) || !isStr(v.title) || !isIso(v.createdAt) || !isOptStr(v.turnId) || !isOptStr(v.outside)) {
    return false;
  }
  const kindCount = [v.start, v.send, v.panel].filter((x) => x !== undefined).length;
  if (kindCount !== 1) return false;
  if (
    v.start !== undefined &&
    !(
      isObj(v.start) &&
      isStr(v.start.text) &&
      isOptStr(v.start.title) &&
      isStr(v.start.cwd) &&
      isOptStr(v.start.accountId) &&
      isOptStr(v.start.poolId) &&
      isOptStr(v.start.model) &&
      (v.start.effort === undefined || EFFORTS.includes(v.start.effort)) &&
      PERMISSION_MODE_LIST.includes(v.start.permissionMode) &&
      isOptStr(v.start.why)
    )
  ) {
    return false;
  }
  if (v.send !== undefined && !(isObj(v.send) && isStr(v.send.threadId) && isStr(v.send.threadTitle) && isStr(v.send.text))) {
    return false;
  }
  if (v.panel !== undefined && !(isObj(v.panel) && isStr(v.panel.cwd) && isStr(v.panel.panelId) && isStr(v.panel.title))) {
    return false;
  }
  if (v.pressed !== undefined && !(isObj(v.pressed) && isIso(v.pressed.at) && isStr(v.pressed.threadId))) return false;
  if (v.failed !== undefined && !(isObj(v.failed) && isIso(v.failed.at) && isStr(v.failed.error))) return false;
  return true;
}
function isQueuedCall(v: unknown): boolean {
  return isObj(v) && isStr(v.itemId) && isStr(v.name) && isStr(v.title) && isObj(v.input);
}
function isLabReviewLedger(v: unknown): boolean {
  return (
    isObj(v) &&
    isStr(v.reviewer) &&
    typeof v.independent === 'boolean' &&
    isNum(v.rounds) &&
    isStr(v.threadId) &&
    (v.panel === undefined ||
      (Array.isArray(v.panel) &&
        v.panel.every((p: unknown) => isObj(p) && isStr(p.reviewer) && isStr(p.threadId) && typeof p.independent === 'boolean'))) &&
    typeof v.passed === 'boolean' &&
    isOptTrue(v.unstructured) &&
    isOptTrue(v.unchecked) &&
    Array.isArray(v.findings) &&
    v.findings.every(
      (f: unknown) =>
        isObj(f) &&
        isNum(f.id) &&
        isNum(f.round) &&
        REVIEW_SEVERITIES.includes(f.severity) &&
        isStr(f.claim) &&
        isOptStr(f.where) &&
        isOptStr(f.case) &&
        (f.outcome === undefined || REVIEW_OUTCOMES.includes(f.outcome)) &&
        isOptStr(f.note) &&
        isOptStr(f.by),
    )
  );
}
function isPatchChanges(v: unknown): boolean {
  if (!isObj(v)) return false;
  if (!isOptIso(v.since) || !isOptTrue(v.recheck) || !isOptStr(v.note)) return false;
  if (
    v.files !== undefined &&
    !(
      Array.isArray(v.files) &&
      v.files.every(
        (f: unknown) =>
          isObj(f) &&
          isStr(f.path) &&
          ['changed', 'added', 'removed'].includes(f.was) &&
          (f.commits === undefined || (Array.isArray(f.commits) && f.commits.every((c: unknown) => isObj(c) && isStr(c.sha) && isStr(c.subject)))) &&
          isOptNum(f.moreCommits) &&
          isOptTrue(f.uncommitted) &&
          isOptStr(f.diff) &&
          Object.keys(f).every((k) => ['path', 'was', 'commits', 'moreCommits', 'uncommitted', 'diff'].includes(k)),
      )
    )
  ) {
    return false;
  }
  return Object.keys(v).every((k) => ['since', 'recheck', 'note', 'files'].includes(k));
}

const PERSISTED: Record<EventBody['type'], (e: Obj) => string | null> = {
  'review.updated': (e) => (isDesignReview(e.review) ? null : 'review'),
  'button.updated': (e) => (isReplyButton(e.button) ? null : 'button'),
  'user.message': (e) =>
    isStr(e.text) &&
    Array.isArray(e.images) &&
    e.images.every(isImageRef) &&
    (e.videos === undefined || (Array.isArray(e.videos) && e.videos.every(isImageRef))) &&
    (e.origin === undefined || MESSAGE_ORIGINS.includes(e.origin)) &&
    isOptStr(e.wakeReason) &&
    isOptStr(e.scheduleId) &&
    isOptStr(e.reviewId) &&
    (e.reviewResponse === undefined || isReviewDraft(e.reviewResponse)) &&
    (e.answers === undefined || (Array.isArray(e.answers) && e.answers.every((a: unknown) => isObj(a) && isStr(a.action) && isStr(a.answer)))) &&
    isOptNum(e.editOf) &&
    isOptStr(e.sentAs)
      ? null
      : 'text, images, videos?, origin?, wakeReason?, scheduleId?, reviewId?, reviewResponse?, answers?, editOf?, sentAs?',
  'assistant.text': (e) =>
    isStr(e.itemId) && isStr(e.text) && isOptTrue(e.summary) && isOptTrue(e.givesWay) && isOptTrue(e.narration) && isOptTrue(e.final) && isOptNum(e.part)
      ? null
      : 'itemId, text, summary?, givesWay?, narration?, final?, part?',
  reasoning: (e) => (isStr(e.itemId) && isStr(e.text) ? null : 'itemId, text'),
  'tool.call': (e) =>
    isStr(e.itemId) && isStr(e.name) && TOOL_KINDS.includes(e.kind) && isStr(e.title) && !e.title.includes('\n') && isObj(e.input)
      ? null
      : 'itemId, name, kind, title, input',
  'tool.result': (e) =>
    isStr(e.itemId) &&
    typeof e.ok === 'boolean' &&
    isStr(e.text) &&
    Buffer.byteLength(e.text) <= 64 * 1024 &&
    typeof e.truncated === 'boolean' &&
    isOptStr(e.blobPath) &&
    Array.isArray(e.images) &&
    e.images.every(isImageRef)
      ? null
      : 'itemId, ok, text<=64KB, truncated, images',
  'edit.diff': (e) =>
    isStr(e.itemId) &&
    isStr(e.path) &&
    Array.isArray(e.hunks) &&
    e.hunks.every(
      (h: Obj) =>
        isNum(h.oldStart) &&
        isNum(h.oldLines) &&
        isNum(h.newStart) &&
        isNum(h.newLines) &&
        Array.isArray(h.lines) &&
        h.lines.every((l: unknown) => isStr(l) && [' ', '-', '+'].includes(l[0])),
    ) &&
    isOptTrue(e.moved)
      ? null
      : 'itemId, path, hunks, moved?',
  'approval.requested': (e) =>
    isStr(e.approvalId) &&
    isOptStr(e.itemId) &&
    isStr(e.name) &&
    isStr(e.title) &&
    isOptStr(e.reason) &&
    isObj(e.input) &&
    Array.isArray(e.options) &&
    e.options.every((o: string) => ['allow', 'allowAlways', 'deny'].includes(o))
      ? null
      : 'approvalId, name, title, input, options',
  'approval.queued': (e) =>
    isStr(e.approvalId) && Array.isArray(e.calls) && e.calls.every(isQueuedCall) ? null : 'approvalId, calls',
  'question.requested': (e) =>
    isStr(e.approvalId) &&
    isOptStr(e.itemId) &&
    Array.isArray(e.questions) &&
    e.questions.every(
      (q: Obj) =>
        isStr(q.question) &&
        typeof q.multiSelect === 'boolean' &&
        isOptStr(q.header) &&
        Array.isArray(q.options) &&
        q.options.every((o: Obj) => isStr(o.label) && isOptStr(o.description)),
    )
      ? null
      : 'approvalId, questions',
  'secret.requested': (e) =>
    isStr(e.approvalId) && isOptStr(e.itemId) && isStr(e.label) && isStr(e.reason) && isOptStr(e.placeholder)
      ? null
      : 'approvalId, itemId?, label, reason, placeholder?',
  'approval.resolved': (e) =>
    isStr(e.approvalId) && ['allow', 'allowAlways', 'deny', 'answered', 'expired'].includes(e.decision) && isOptStr(e.message)
      ? null
      : 'approvalId, decision',
  'plan.updated': (e) =>
    Array.isArray(e.entries) && e.entries.every((x: Obj) => isStr(x.text) && ['pending', 'in_progress', 'completed'].includes(x.status)) ? null : 'entries',
  'plan.proposed': (e) => (isStr(e.itemId) && isStr(e.text) ? null : 'itemId, text'),
  'plan.resolved': (e) => (isStr(e.itemId) && ['go', 'revise'].includes(e.decision) ? null : 'itemId, decision'),
  'turn.started': (e) =>
    isStr(e.turnId) &&
    (e.wokeBy === undefined || (Array.isArray(e.wokeBy) && e.wokeBy.every((w: unknown) => isObj(w) && BACKGROUND_KINDS.includes(w.kind) && isStr(w.description))))
      ? null
      : 'turnId, wokeBy?',
  'turn.completed': (e) =>
    isStr(e.turnId) &&
    ['completed', 'interrupted', 'failed'].includes(e.outcome) &&
    isNum(e.durationMs) &&
    isOptNum(e.costUsd) &&
    (e.usage === undefined || isTokenCounts(e.usage)) &&
    isOptStr(e.error) &&
    (e.errorKind === undefined || (isStr(e.errorKind) && e.errorKind in ERROR_KIND_SET)) &&
    (e.needs === undefined || ['you', 'nothing'].includes(e.needs)) &&
    (e.asks === undefined || isAsks(e.asks)) &&
    (e.carriedAsks === undefined ||
      (isObj(e.carriedAsks) && isNum(e.carriedAsks.seq) && (e.carriedAsks.ticked === undefined || (Array.isArray(e.carriedAsks.ticked) && e.carriedAsks.ticked.every(isNum))))) &&
    (e.next === undefined || (Array.isArray(e.next) && e.next.every(isStr))) &&
    (e.nextPick === undefined || e.nextPick === 'one') &&
    isOptNum(e.nextSuggested) &&
    (e.needsFrom === undefined || ['tool', 'text'].includes(e.needsFrom)) &&
    (e.review === undefined || isLabReviewLedger(e.review))
      ? null
      : 'turnId, outcome, durationMs, usage, errorKind, needs, asks, carriedAsks?, next?, nextPick?, nextSuggested?, needsFrom, review?',
  'asks.ticked': (e) =>
    isNum(e.asksSeq) &&
    Array.isArray(e.ticked) &&
    e.ticked.every(isNum) &&
    (e.resolved === undefined || (Array.isArray(e.resolved) && e.resolved.every(isNum)))
      ? null
      : 'asksSeq, ticked, resolved?',
  'system.note': (e) =>
    isStr(e.text) &&
    isOptTrue(e.wake) &&
    isOptTrue(e.login) &&
    isOptTrue(e.folder) &&
    isOptTrue(e.savedMessage) &&
    isOptTrue(e.boxLost) &&
    isOptTrue(e.outside) &&
    isOptStr(e.supersededReminder) &&
    isOptBool(e.queuedUserInput)
      ? null
      : 'text, wake?, login?, folder?, savedMessage?, boxLost?, outside?, supersededReminder?, queuedUserInput?',
  error: (e) => (isStr(e.message) ? null : 'message'),
  'action.run': (e) =>
    isStr(e.actionId) &&
    isStr(e.patch) &&
    isStr(e.title) &&
    isStr(e.command) &&
    typeof e.ok === 'boolean' &&
    isOptNum(e.exitCode) &&
    isStr(e.text) &&
    typeof e.truncated === 'boolean' &&
    isNum(e.durationMs) &&
    (e.trigger === undefined || e.trigger === 'turn.end' || e.trigger === 'worktree.setup' || e.trigger === 'worktree.teardown')
      ? null
      : 'actionId, patch, title, command, ok, exitCode?, text, truncated, durationMs, trigger?',
  'thread.rewound': (e) =>
    isNum(e.fromSeq) &&
    isNum(e.toSeq) &&
    e.toSeq === e.seq - 1 &&
    e.fromSeq <= e.toSeq &&
    e.turnId === undefined &&
    isObj(e.files) &&
    Array.isArray(e.files.undone) &&
    e.files.undone.every(isStr) &&
    Array.isArray(e.files.failed) &&
    e.files.failed.every((f: Obj) => isStr(f.path) && isStr(f.reason)) &&
    ['checkpoint', 'diffs', 'none'].includes(e.files.how)
      ? null
      : 'fromSeq, toSeq (seq - 1), no turnId, files { undone, failed, how }',
};

const TRANSIENT: Record<DeltaType, (e: Obj) => string | null> = {
  'assistant.text.delta': (e) => (isStr(e.itemId) && isStr(e.text) ? null : 'itemId, text'),
  'reasoning.delta': (e) => (isStr(e.itemId) && isStr(e.text) ? null : 'itemId, text'),
  'tool.output.delta': (e) => (isStr(e.itemId) && isStr(e.text) ? null : 'itemId, text'),
};

export const CHECKED_PERSISTED_TYPES: ReadonlySet<string> = new Set(Object.keys(PERSISTED));
export const CHECKED_TRANSIENT_TYPES: ReadonlySet<string> = new Set(Object.keys(TRANSIENT));

// Returns a list of problems (empty when the event is fine).
export function checkEvent(e: Obj): string[] {
  const problems: string[] = [];
  if (!isNum(e.seq) || e.seq < 0) problems.push('seq');
  if (!isIso(e.ts)) problems.push('ts');
  if (!isStr(e.threadId)) problems.push('threadId');
  if (e.turnId !== undefined && !isStr(e.turnId)) problems.push('turnId');
  const type = isStr(e.type) ? e.type : '';
  const check = PERSISTED_TYPES.has(type)
    ? (PERSISTED as Record<string, (ev: Obj) => string | null>)[type]
    : TRANSIENT_TYPES.has(type)
      ? (TRANSIENT as Record<string, (ev: Obj) => string | null>)[type]
      : undefined;
  if (!check) problems.push(`unknown type ${e.type}`);
  else {
    const p = check(e);
    if (p) problems.push(`${e.type}: ${p}`);
  }
  return problems;
}

export function isTransient(e: Obj): boolean {
  return isStr(e.type) && TRANSIENT_TYPES.has(e.type);
}

// Persisted events must arrive in seq order with no gaps; transient ones
// carry the seq of the last persisted event.
export function checkSequence(events: Obj[], startAfter = 0): string[] {
  const problems: string[] = [];
  let last = startAfter;
  for (const e of events) {
    problems.push(...checkEvent(e).map((p) => `seq ${e.seq}: ${p}`));
    if (isTransient(e)) {
      if (e.seq !== last) problems.push(`transient ${e.type} has seq ${e.seq}, expected ${last}`);
    } else {
      if (e.seq !== last + 1) problems.push(`gap: ${e.type} has seq ${e.seq} after ${last}`);
      last = e.seq;
    }
  }
  return problems;
}

const HOOK_ALLOWED: Record<keyof Hook, true> = {
  id: true,
  title: true,
  on: true,
  command: true,
  exec: true,
  edited: true,
  tell: true,
  patch: true,
  folder: true,
  projectId: true,
  note: true,
};
const PATCH_INFO_ALLOWED: Record<keyof PatchInfo, true> = {
  id: true,
  source: true,
  file: true,
  folder: true,
  projectId: true,
  error: true,
  matched: true,
  liveError: true,
  editsAsk: true,
  untrusted: true,
  hash: true,
  helpers: true,
  changes: true,
  grants: true,
  icon: true,
  iconFile: true,
};
const SUBAGENT_ALLOWED: Record<keyof Subagent, true> = {
  id: true,
  itemId: true,
  parentId: true,
  description: true,
  agentType: true,
  model: true,
  effort: true,
  status: true,
  background: true,
  activity: true,
  summary: true,
  toolUses: true,
  startedAt: true,
  endedAt: true,
};
const THREAD_PROJECT_ALLOWED: Record<keyof ThreadProject, true> = {
  id: true,
  title: true,
  by: true,
  pinned: true,
  at: true,
  why: true,
};
const PANEL_REQUEST_ALLOWED: Record<keyof PanelRequest, true> = {
  id: true,
  panel: true,
  title: true,
  where: true,
  highlight: true,
  reload: true,
  at: true,
};
const ASK_ALLOWED: Record<keyof OpenAsk, true> = {
  action: true,
  taskId: true,
  where: true,
  reply: true,
  why: true,
  options: true,
  optionNotes: true,
  suggested: true,
  links: true,
  ticked: true,
};
const SUMMARY_ALLOWED: Record<keyof ThreadSummary, true> = {
  id: true,
  title: true,
  cwd: true,
  accountId: true,
  poolId: true,
  waitingForRoom: true,
  carryOnAtReset: true,
  waitingForNetwork: true,
  provider: true,
  model: true,
  effort: true,
  modelInUse: true,
  effortInUse: true,
  permissionMode: true,
  status: true,
  live: true,
  needsYou: true,
  needs: true,
  asks: true,
  asksSeq: true,
  asksAfterJobs: true,
  pendingReviews: true,
  createdAt: true,
  updatedAt: true,
  lastActivityAt: true,
  snoozedUntil: true,
  snoozedUntilRestart: true,
  snoozedUntilRelease: true,
  wakeOnEmptyInbox: true,
  wakeWhen: true,
  waitingOn: true,
  awaitingAppRestart: true,
  awaitingRuns: true,
  awaitingApp: true,
  woke: true,
  onOldRunner: true,
  waitState: true,
  archivedAt: true,
  archivedBy: true,
  archiveVerdict: true,
  quietlyArchived: true,
  starredAt: true,
  coordinatorProjectId: true,
  preview: true,
  lastSeq: true,
  lastSeenSeq: true,
  nativeSessionId: true,
  contextTokens: true,
  contextWindow: true,
  costUsd: true,
  panels: true,
  actions: true,
  hooks: true,
  patches: true,
  background: true,
  subagents: true,
  projects: true,
  highlightsAt: true,
  worktree: true,
  schedule: true,
  startedBy: true,
  outside: true,
  outsideAt: true,
  detached: true,
  asked: true,
  keywords: true,
  panelRequest: true,
  share: true,
  moving: true,
  sample: true,
  looseEnds: true,
};
const SUMMARY_ALLOWED_SET = new Set<string>(Object.keys(SUMMARY_ALLOWED));
const PANEL_ALLOWED: Record<keyof Panel, true> = {
  id: true,
  title: true,
  kind: true,
  url: true,
  icon: true,
  iconFile: true,
  patch: true,
  projectId: true,
  note: true,
  badge: true,
  summary: true,
  convex: true,
  from: true,
};
const ACTION_ALLOWED: Record<keyof Action, true> = {
  id: true,
  title: true,
  kind: true,
  command: true,
  prompt: true,
  url: true,
  patch: true,
  folder: true,
  projectId: true,
  note: true,
  badge: true,
  icon: true,
  iconFile: true,
};
const ACCOUNT_ALLOWED: Record<keyof Account, true> = {
  id: true,
  provider: true,
  title: true,
  configDir: true,
  defaultModel: true,
  models: true,
  defaultEffort: true,
  email: true,
  plan: true,
  note: true,
  usage: true,
  signedOut: true,
  loginEndsAt: true,
  planEnded: true,
  yearToken: true,
  resetHint: true,
};
const CLI_STATUS_ALLOWED: Record<keyof CliStatus, true> = {
  provider: true,
  path: true,
  managedBy: true,
  installedVersion: true,
  latestVersion: true,
  status: true,
  policy: true,
  inUse: true,
  previousVersion: true,
  canUpdateNow: true,
  checkedAt: true,
  hold: true,
  update: true,
};

export function checkSummary(t: Obj): string[] {
  const problems: string[] = [];
  for (const k of ['id', 'title', 'cwd', 'accountId', 'preview']) if (!isStr(t[k])) problems.push(k);
  if (!PROVIDER_LIST.includes(t.provider)) problems.push('provider');
  if (!PERMISSION_MODE_LIST.includes(t.permissionMode)) problems.push('permissionMode');
  if (!STATUSES.includes(t.status)) problems.push('status');
  for (const k of ['live', 'needsYou']) if (typeof t[k] !== 'boolean') problems.push(k);
  for (const k of ['createdAt', 'updatedAt', 'lastActivityAt']) if (!isIso(t[k])) problems.push(k);
  for (const k of ['lastSeq', 'lastSeenSeq']) if (!isNum(t[k])) problems.push(k);
  if (isStr(t.preview) && (t.preview.length > 140 || t.preview.includes('\n'))) problems.push('preview too long or multi-line');
  if (t.keywords !== undefined && (!isStr(t.keywords) || !t.keywords || t.keywords.length > 200 || t.keywords !== t.keywords.toLowerCase() || /\s{2}|\n/.test(t.keywords))) problems.push('keywords');
  if (t.asked !== undefined && (!isStr(t.asked) || !t.asked || t.asked.length > 140 || t.asked.includes('\n'))) problems.push('asked');
  if (isStr(t.title) && t.title.length > 200) problems.push('title');
  for (const k of ['model', 'modelInUse', 'snoozedUntil', 'archivedAt', 'nativeSessionId', 'coordinatorProjectId']) if (t[k] !== undefined && !isStr(t[k])) problems.push(k);
  if (t.starredAt !== undefined && !isIso(t.starredAt)) problems.push('starredAt');
  if (t.waitState !== undefined && !(typeof t.waitState === 'string' && t.waitState in WAIT_STATES)) problems.push('waitState');
  if (t.archivedBy !== undefined && (!['mike', 'agent', 'threadbear'].includes(t.archivedBy as string) || t.archivedAt === undefined)) problems.push('archivedBy');
  if (t.quietlyArchived !== undefined && (!isIso(t.quietlyArchived?.at) || !isStr(t.quietlyArchived?.why) || t.archivedAt === undefined || Object.keys(t.quietlyArchived).some((k) => !['at', 'why'].includes(k)))) problems.push('quietlyArchived');
  if (t.archiveVerdict !== undefined && (!ARCHIVE_VERDICT_LIST.includes(t.archiveVerdict as string) || t.archivedAt === undefined)) problems.push('archiveVerdict');
  if (t.poolId !== undefined && (!isStr(t.poolId) || !t.poolId)) problems.push('poolId');
  if (t.carryOnAtReset !== undefined && t.carryOnAtReset !== false) problems.push('carryOnAtReset');
  if (t.waitingForRoom !== undefined) {
    const w = t.waitingForRoom;
    const ok = isObj(w) && isIso(w.until) && isOptStr(w.accountId) && Object.keys(w).every((k) => ['until', 'accountId'].includes(k));
    if (!ok) problems.push('waitingForRoom');
  }
  if (t.waitingForNetwork !== undefined) {
    const w = t.waitingForNetwork;
    if (!(isObj(w) && isIso(w.since) && Object.keys(w).every((k) => k === 'since'))) problems.push('waitingForNetwork');
  }
  if (t.snoozedUntilRestart !== undefined && (t.snoozedUntilRestart !== true || !isStr(t.snoozedUntil))) problems.push('snoozedUntilRestart');
  if (t.snoozedUntilRelease !== undefined && (t.snoozedUntilRelease !== true || t.snoozedUntilRestart !== true)) problems.push('snoozedUntilRelease');
  if (t.wakeOnEmptyInbox !== undefined && (t.wakeOnEmptyInbox !== true || !isStr(t.snoozedUntil))) problems.push('wakeOnEmptyInbox');
  if (t.wakeWhen !== undefined) {
    const w = t.wakeWhen;
    const ok =
      isObj(w) &&
      isStr(w.said) &&
      isStr(t.snoozedUntil) &&
      isOptStr(w.topic) &&
      isOptTrue(w.pending) &&
      isOptTrue(w.agent) &&
      Object.keys(w).every((k) => ['said', 'topic', 'pending', 'agent'].includes(k));
    if (!ok) problems.push('wakeWhen');
  }
  if (t.waitingOn !== undefined) {
    const w = t.waitingOn;
    const ok =
      Array.isArray(w) &&
      w.length > 0 &&
      isStr(t.snoozedUntil) &&
      w.every(
        (x: any) =>
          x &&
          isStr(x.threadId) &&
          isStr(x.title) &&
          isOptStr(x.until) &&
          isOptTrue(x.done) &&
          Object.keys(x).every((k) => ['threadId', 'title', 'until', 'done'].includes(k)),
      );
    if (!ok) problems.push('waitingOn');
  }
  if (t.awaitingAppRestart !== undefined && t.awaitingAppRestart !== true) problems.push('awaitingAppRestart');
  if (t.awaitingRuns !== undefined && t.awaitingRuns !== true) problems.push('awaitingRuns');
  if (t.awaitingApp !== undefined) {
    const a = t.awaitingApp;
    const ok = isObj(a) && isOptStr(a.commit) && isOptStr(a.short) && Object.keys(a).every((k) => ['commit', 'short'].includes(k));
    if (!ok) problems.push('awaitingApp');
  }
  if (t.woke !== undefined) {
    const w = t.woke;
    const ok = isObj(w) && isIso(w.at) && isOptIso(w.since) && Object.keys(w).every((k) => ['at', 'since'].includes(k));
    if (!ok) problems.push('woke');
  }
  if (t.onOldRunner !== undefined && typeof t.onOldRunner !== 'boolean') problems.push('onOldRunner');
  if (t.asksAfterJobs !== undefined && t.asksAfterJobs !== true) problems.push('asksAfterJobs');
  if (t.pendingReviews !== undefined && !(Number.isInteger(t.pendingReviews) && t.pendingReviews > 0)) problems.push('pendingReviews');
  if (t.detached !== undefined && t.detached !== true) problems.push('detached');
  if (t.sample !== undefined && t.sample !== true) problems.push('sample');
  if (t.outside !== undefined) {
    const o = t.outside;
    const ok =
      isObj(o) &&
      isStr(o.source) &&
      isStr(o.since) &&
      (o.since === '' || isIso(o.since)) &&
      (o.savedMode === undefined || PERMISSION_MODE_LIST.includes(o.savedMode)) &&
      Object.keys(o).every((k) => ['source', 'since', 'savedMode'].includes(k));
    if (!ok) problems.push('outside');
  }
  if (t.outsideAt !== undefined && !isIso(t.outsideAt)) problems.push('outsideAt');
  if (t.schedule !== undefined) {
    const sc = t.schedule;
    const ok = isObj(sc) && isStr(sc.id) && isStr(sc.title) && Object.keys(sc).every((k) => ['id', 'title'].includes(k));
    if (!ok) problems.push('schedule');
  }
  if (t.startedBy !== undefined) {
    const sb = t.startedBy;
    const ok =
      isObj(sb) &&
      STARTED_BY_KINDS.includes(sb.kind) &&
      isStr(sb.label) &&
      isOptStr(sb.icon) &&
      isOptStr(sb.threadId) &&
      isOptStr(sb.threadTitle) &&
      isOptStr(sb.why) &&
      isOptStr(sb.scheduledBy) &&
      (sb.editedBy === undefined || (Array.isArray(sb.editedBy) && sb.editedBy.every(isStr))) &&
      Object.keys(sb).every((k) => ['kind', 'label', 'icon', 'threadId', 'threadTitle', 'why', 'scheduledBy', 'editedBy'].includes(k));
    if (!ok) problems.push('startedBy');
  }
  if (t.moving !== undefined) {
    const m = t.moving;
    const ok =
      isObj(m) &&
      isStr(m.moveId) &&
      isStr(m.to) &&
      isStr(m.toName) &&
      isStr(m.state) &&
      isOptStr(m.note) &&
      Object.keys(m).every((k) => ['moveId', 'to', 'toName', 'state', 'note'].includes(k));
    if (!ok) problems.push('moving');
  }
  for (const k of ['effort', 'effortInUse']) if (t[k] !== undefined && !EFFORTS.includes(t[k])) problems.push(k);
  for (const k of ['contextTokens', 'contextWindow', 'costUsd']) if (t[k] !== undefined && !isNum(t[k])) problems.push(k);
  if (t.panels !== undefined) {
    if (!Array.isArray(t.panels) || t.panels.length === 0) problems.push('panels (absent when empty)');
    else for (const p of t.panels) problems.push(...checkPanel(p).map((x) => `panels: ${x}`));
  }
  if (t.actions !== undefined) {
    if (!Array.isArray(t.actions) || t.actions.length === 0) problems.push('actions (absent when empty)');
    else for (const a of t.actions) problems.push(...checkAction(a).map((x) => `actions: ${x}`));
  }
  if (t.hooks !== undefined) {
    if (!Array.isArray(t.hooks) || t.hooks.length === 0) problems.push('hooks (absent when empty)');
    else {
      for (const h of t.hooks) {
        if (!isStr(h.id) || !isStr(h.title) || !isStr(h.patch) || h.on !== 'turn.end' || !isStr(h.command) || !['failures', 'always', 'never'].includes(h.tell)) {
          problems.push('hooks: id, title, on, command, tell, patch');
        }
        for (const k of ['exec', 'edited', 'note', 'folder', 'projectId']) if (h[k] !== undefined && !isStr(h[k])) problems.push(`hooks: ${k}`);
        for (const k of Object.keys(h)) if (!(k in HOOK_ALLOWED)) problems.push(`hooks: unexpected field ${k}`);
      }
    }
  }
  if (t.patches !== undefined) {
    if (!Array.isArray(t.patches) || t.patches.length === 0) problems.push('patches (absent when empty)');
    else {
      for (const p of t.patches) {
        if (!isStr(p.id) || !['builtin', 'home', 'project', 'claude'].includes(p.source)) problems.push('patches: id, source');
        for (const k of ['file', 'error', 'folder', 'projectId', 'liveError', 'editsAsk', 'icon', 'iconFile']) if (p[k] !== undefined && !isStr(p[k])) problems.push(`patches: ${k}`);
        if (p.matched !== undefined && (!Array.isArray(p.matched) || !p.matched.every(isStr))) problems.push('patches: matched');
        if (p.untrusted !== undefined && (!['new', 'changed'].includes(p.untrusted) || !/^[0-9a-f]{64}$/.test(p.hash ?? '') || !isStr(p.file))) problems.push('patches: untrusted needs file and hash');
        if (p.hash !== undefined && p.untrusted === undefined) problems.push('patches: hash only with untrusted');
        if (p.helpers !== undefined && (p.untrusted === undefined || !Array.isArray(p.helpers) || !p.helpers.every(isStr))) problems.push('patches: helpers only with untrusted');
        if (p.changes !== undefined && !isPatchChanges(p.changes)) problems.push('patches: changes');
        if (p.grants !== undefined && (p.untrusted === undefined || p.source !== 'claude' || !Array.isArray(p.grants) || !p.grants.every(isStr))) problems.push('patches: grants only with untrusted claude settings');
        for (const k of Object.keys(p)) if (!(k in PATCH_INFO_ALLOWED)) problems.push(`patches: unexpected field ${k}`);
      }
    }
  }
  if (t.background !== undefined) {
    const ok =
      Array.isArray(t.background) &&
      t.background.length > 0 &&
      t.background.every((b: Obj) => BACKGROUND_KINDS.includes(b.kind) && isStr(b.description) && (b.finished === undefined || b.finished === true));
    if (!ok) problems.push('background');
  }
  if (t.subagents !== undefined) {
    const SUB_STATUS = ['running', 'completed', 'failed', 'stopped'];
    const ok =
      Array.isArray(t.subagents) &&
      t.subagents.length > 0 &&
      t.subagents.length <= 20 &&
      t.subagents.every(
        (a: Obj) =>
          isStr(a.id) &&
          isOptStr(a.itemId) &&
          isOptStr(a.parentId) &&
          isStr(a.description) &&
          isOptStr(a.agentType) &&
          isOptStr(a.model) &&
          isOptStr(a.effort) &&
          SUB_STATUS.includes(a.status) &&
          typeof a.background === 'boolean' &&
          isOptStr(a.summary) &&
          isOptNum(a.toolUses) &&
          isStr(a.startedAt) &&
          (a.status === 'running') === (a.endedAt === undefined) &&
          (a.activity === undefined || a.status === 'running') &&
          Object.keys(a).every((k) => k in SUBAGENT_ALLOWED),
      );
    if (!ok) problems.push('subagents');
  }
  if (t.projects !== undefined) {
    const ok =
      Array.isArray(t.projects) &&
      t.projects.length > 0 &&
      t.projects.every(
        (p: Obj) =>
          isStr(p.id) &&
          isStr(p.title) &&
          ['mike', 'agent', 'librarian'].includes(p.by) &&
          isIso(p.at) &&
          isOptTrue(p.pinned) &&
          isOptStr(p.why) &&
          Object.keys(p).every((k) => k in THREAD_PROJECT_ALLOWED),
      );
    if (!ok) problems.push('projects');
  }
  if (t.needs !== undefined && !['you', 'nothing'].includes(t.needs)) problems.push('needs');
  if (t.asks !== undefined && !(isAsks(t.asks) && t.asks.every((a: Obj) => a.ticked === undefined || a.ticked === true))) problems.push('asks');
  if ((t.asks === undefined) !== (t.asksSeq === undefined) || (t.asksSeq !== undefined && !isNum(t.asksSeq))) problems.push('asksSeq');
  if (t.worktree !== undefined) {
    const w = t.worktree;
    const ok = isObj(w) && isStr(w.branch) && isStr(w.mainCheckout) && isStr(w.path) && Object.keys(w).every((k) => ['branch', 'mainCheckout', 'path'].includes(k));
    if (!ok) problems.push('worktree');
  }
  if (t.highlightsAt !== undefined && !isIso(t.highlightsAt)) problems.push('highlightsAt');
  if (t.panelRequest !== undefined) {
    const r = t.panelRequest;
    const ok =
      isObj(r) &&
      isStr(r.id) &&
      isStr(r.panel) &&
      isStr(r.title) &&
      isIso(r.at) &&
      (r.where === undefined || ['tab', 'left', 'right', 'top', 'bottom', 'window'].includes(r.where)) &&
      (r.highlight === undefined || (isStr(r.highlight) && r.panel === 'highlights')) &&
      isOptTrue(r.reload) &&
      Object.keys(r).every((k) => k in PANEL_REQUEST_ALLOWED);
    if (!ok) problems.push('panelRequest');
  }
  if (t.share !== undefined) {
    const s = t.share;
    const ok = isObj(s) && ['off', 'link'].includes(s.access) && isStr(s.slug) && isIso(s.updatedAt) && Object.keys(s).every((k) => ['access', 'slug', 'updatedAt'].includes(k));
    if (!ok) problems.push('share');
  }
  if (t.looseEnds !== undefined) {
    const l = t.looseEnds;
    const ok =
      isObj(l) &&
      Number.isInteger(l.seq) &&
      isIso(l.at) &&
      Array.isArray(l.ends) &&
      l.ends.every(
        (e: any) =>
          ['unlanded', 'uncommitted', 'unpushed', 'unmerged', 'thread', 'running', 'scheduled'].includes(e.kind) &&
          isStr(e.text) &&
          (e.threadId === undefined || isStr(e.threadId)) &&
          (e.at === undefined || isIso(e.at)) &&
          Object.keys(e).every((k) => ['kind', 'text', 'threadId', 'at'].includes(k)),
      ) &&
      Object.keys(l).every((k) => ['seq', 'ends', 'at'].includes(k));
    if (!ok) problems.push('looseEnds');
  }
  for (const k of Object.keys(t)) if (!SUMMARY_ALLOWED_SET.has(k)) problems.push(`unexpected field ${k}`);
  return problems;
}

function isAsks(v: unknown): boolean {
  return (
    Array.isArray(v) &&
    v.every(
      (a: Obj) =>
        isObj(a) &&
        isStr(a.action) &&
        isOptStr(a.taskId) &&
        isOptStr(a.where) &&
        isOptStr(a.reply) &&
        isOptStr(a.why) &&
        (a.options === undefined || (Array.isArray(a.options) && a.options.every(isStr))) &&
        (a.optionNotes === undefined || (Array.isArray(a.optionNotes) && a.optionNotes.every(isStr))) &&
        isOptNum(a.suggested) &&
        (a.links === undefined || (Array.isArray(a.links) && a.links.every((l: unknown) => isObj(l) && isStr(l.title) && isStr(l.url)))) &&
        isOptTrue(a.ticked) &&
        Object.keys(a).every((k) => k in ASK_ALLOWED),
    )
  );
}

function checkModelChoice(m: Obj): string[] {
  const problems: string[] = [];
  for (const k of ['id', 'model', 'title']) if (!isStr(m?.[k])) problems.push(k);
  if (m?.description !== undefined && !isStr(m.description)) problems.push('description');
  if (m?.effortLevels !== undefined && !(Array.isArray(m.effortLevels) && m.effortLevels.every((l: unknown) => EFFORTS.includes(l as string)))) {
    problems.push('effortLevels');
  }
  if (m?.defaultEffort !== undefined && !EFFORTS.includes(m.defaultEffort)) problems.push('defaultEffort');
  return problems.map((p) => `models[${m?.id}].${p}`);
}

function checkUsage(u: Obj): string[] {
  const problems: string[] = [];
  if (!isObj(u)) return ['usage'];
  if (!Array.isArray(u.windows)) problems.push('usage.windows');
  else {
    for (const w of u.windows) {
      if (!WINDOW_KINDS.includes(w?.kind)) problems.push('usage.windows.kind');
      if (!isStr(w?.title)) problems.push('usage.windows.title');
      if (!isNum(w?.remainingPercent) || w.remainingPercent < 0 || w.remainingPercent > 100) problems.push('usage.windows.remainingPercent');
      if (w?.resetsAt !== undefined && !isIso(w.resetsAt)) problems.push('usage.windows.resetsAt');
      if (w?.detail !== undefined && !isStr(w.detail)) problems.push('usage.windows.detail');
    }
  }
  if (!isIso(u.readAt)) problems.push('usage.readAt');
  if (u.source !== 'tokenStats' && u.source !== 'live' && u.source !== 'shared') problems.push('usage.source');
  for (const k of ['stale', 'blocked']) if (u[k] !== undefined && typeof u[k] !== 'boolean') problems.push(`usage.${k}`);
  if (u.notice !== undefined && !isStr(u.notice)) problems.push('usage.notice');
  if (u.resets !== undefined) {
    const r = u.resets;
    const ok =
      isObj(r) &&
      isNum(r.available) &&
      isOptIso(r.nextExpiresAt) &&
      isOptIso(r.readAt) &&
      Object.keys(r).every((k) => ['available', 'nextExpiresAt', 'readAt'].includes(k));
    if (!ok) problems.push('usage.resets');
  }
  return problems;
}

export function checkAccount(a: Obj): string[] {
  const problems: string[] = [];
  for (const k of ['id', 'title', 'configDir']) if (!isStr(a[k])) problems.push(k);
  if (!PROVIDER_LIST.includes(a.provider)) problems.push('provider');
  for (const k of ['defaultModel', 'email', 'plan', 'note']) if (a[k] !== undefined && !isStr(a[k])) problems.push(k);
  if (a.defaultEffort !== undefined && !EFFORTS.includes(a.defaultEffort)) problems.push('defaultEffort');
  if (a.models !== undefined) {
    if (!Array.isArray(a.models)) problems.push('models');
    else for (const m of a.models) problems.push(...checkModelChoice(m));
  }
  if (a.usage !== undefined) problems.push(...checkUsage(a.usage));
  if (!isOptBool(a.signedOut)) problems.push('signedOut');
  if (!isOptIso(a.loginEndsAt)) problems.push('loginEndsAt');
  if (!isOptBool(a.planEnded)) problems.push('planEnded');
  if (a.yearToken !== undefined) {
    const yt = a.yearToken;
    const ok = isObj(yt) && isOptIso(yt.madeAt) && Object.keys(yt).every((k) => k === 'madeAt');
    if (!ok) problems.push('yearToken');
  }
  if (a.resetHint !== undefined) {
    const h = a.resetHint;
    const ok =
      isObj(h) &&
      ['out', 'expiring'].includes(h.why) &&
      isNum(h.available) &&
      isOptIso(h.nextExpiresAt) &&
      Object.keys(h).every((k) => ['why', 'available', 'nextExpiresAt'].includes(k));
    if (!ok) problems.push('resetHint');
  }
  for (const k of Object.keys(a)) if (!(k in ACCOUNT_ALLOWED)) problems.push(`unexpected field ${k}`);
  return problems;
}

export function checkCliStatus(c: Obj): string[] {
  const problems: string[] = [];
  if (!PROVIDER_LIST.includes(c.provider)) problems.push('provider');
  if (!isStr(c.path)) problems.push('path');
  if (!['threadbear', 'cli', 'none'].includes(c.managedBy)) problems.push('managedBy');
  if (!['current', 'behind', 'held', 'unknown', 'missing'].includes(c.status)) problems.push('status');
  if (!CLI_POLICY_LIST.includes(c.policy)) problems.push('policy');
  for (const k of ['installedVersion', 'latestVersion', 'previousVersion']) if (c[k] !== undefined && !isStr(c[k])) problems.push(k);
  if (!isOptBool(c.canUpdateNow)) problems.push('canUpdateNow');
  if (c.checkedAt !== undefined && !isIso(c.checkedAt)) problems.push('checkedAt');
  if (!Array.isArray(c.inUse) || !c.inUse.every((u: Obj) => isStr(u?.version) && Array.isArray(u.threadIds) && u.threadIds.every(isStr))) {
    problems.push('inUse');
  }
  if (c.hold !== undefined) {
    const h = c.hold;
    if (
      !isObj(h) ||
      !isStr(h.version) ||
      !isStr(h.reason) ||
      (h.missing !== undefined && !(Array.isArray(h.missing) && h.missing.every(isStr))) ||
      !isOptStr(h.threadId) ||
      !isOptBool(h.investigating)
    ) {
      problems.push('hold');
    }
  }
  if (c.update !== undefined) {
    const u = c.update;
    if (!['waiting', 'running', 'succeeded', 'unchanged', 'failed'].includes(u?.state)) problems.push('update.state');
    if (u?.finishedAt !== undefined && !isIso(u.finishedAt)) problems.push('update.finishedAt');
    for (const k of ['targetVersion', 'message']) if (u?.[k] !== undefined && !isStr(u[k])) problems.push(`update.${k}`);
    if (u?.waitingFor !== undefined && !(Array.isArray(u.waitingFor) && u.waitingFor.every(isStr))) problems.push('update.waitingFor');
  }
  for (const k of Object.keys(c)) if (!(k in CLI_STATUS_ALLOWED)) problems.push(`unexpected field ${k}`);
  return problems;
}

export function checkPanel(p: Obj): string[] {
  const problems: string[] = [];
  for (const k of ['id', 'title', 'patch']) if (!isStr(p[k])) problems.push(k);
  if (p.kind !== 'url' && p.kind !== 'image' && p.kind !== 'list') problems.push('kind');
  if (p.kind === 'url' && !isStr(p.url)) problems.push('url (required for kind url)');
  for (const k of ['url', 'note', 'projectId', 'icon', 'iconFile', 'summary', 'from']) if (p[k] !== undefined && !isStr(p[k])) problems.push(k);
  if (p.badge !== undefined && !(Number.isInteger(p.badge) && p.badge > 0)) problems.push('badge');
  if (p.convex !== undefined) {
    const cx = p.convex;
    const ok =
      isObj(cx) &&
      isStr(cx.deployment) &&
      isStr(cx.deploymentUrl) &&
      isOptStr(cx.team) &&
      isOptStr(cx.project) &&
      Object.keys(cx).every((k) => ['deployment', 'deploymentUrl', 'team', 'project'].includes(k));
    if (!ok) problems.push('convex');
  }
  for (const k of Object.keys(p)) if (!(k in PANEL_ALLOWED)) problems.push(`unexpected field ${k}`);
  return problems;
}

export function checkAction(a: Obj): string[] {
  const problems: string[] = [];
  for (const k of ['id', 'title', 'patch']) if (!isStr(a[k])) problems.push(k);
  if (a.kind !== 'command' && a.kind !== 'prompt' && a.kind !== 'url') problems.push('kind');
  if (a.kind === 'command' && !isStr(a.command)) problems.push('command (required for kind command)');
  if (a.kind === 'prompt' && !isStr(a.prompt)) problems.push('prompt (required for kind prompt)');
  if (a.kind === 'url' && !(isStr(a.url) && /^https?:\/\//.test(a.url as string))) problems.push('url (an http or https page, required for kind url)');
  for (const k of ['command', 'prompt', 'url', 'note', 'folder', 'projectId', 'icon', 'iconFile']) if (a[k] !== undefined && !isStr(a[k])) problems.push(k);
  if (a.badge !== undefined && !(Number.isInteger(a.badge) && a.badge > 0)) problems.push('badge');
  for (const k of Object.keys(a)) if (!(k in ACTION_ALLOWED)) problems.push(`unexpected field ${k}`);
  return problems;
}
