// Experiments (src/experiments.ts): each new feature still being tried
// out is off by default, with a switch in runner.json, and names the
// schedule that asks Alex whether to turn it on for everyone (AGENTS.md,
// "Experiments"), so none is left half-on and forgotten.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { EXPERIMENTS, EXPERIMENTS_DIR, experimentOn, parseExperiment } from '../../src/experiments.ts';
import { tmpDir } from '../helpers/tmp.ts';

const REPO = path.resolve(import.meta.dirname, '..', '..', '..');
const REPO_PREFIXES = [
  'runner/', 'desktop/', 'convex/', 'web/', 'features/', 'docs/',
  'ios/', 'android-native/', 'site/', 'scripts/', 'shared/', 'relay/',
  'mock-runner/', '.github/',
];

function walkFiles(dir: string, exts: readonly string[], skipDirs = new Set(['node_modules', 'target', '.build'])): string[] {
  const out: string[] = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (skipDirs.has(entry.name)) continue;
    const at = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(at, exts, skipDirs));
    else if (exts.some((ext) => entry.name.endsWith(ext))) out.push(at);
  }
  return out;
}

test('experiments: each has a unique id, a landing date, a title and a non-placeholder check-in schedule', () => {
  const ids = new Set<string>();
  for (const x of EXPERIMENTS) {
    assert.ok(/^[a-z][a-zA-Z0-9]*$/.test(x.id), `${x.id}: an id in camelCase`);
    assert.ok(!ids.has(x.id), `${x.id}: listed twice`);
    ids.add(x.id);
    assert.ok(/^\d{4}-\d{2}-\d{2}$/.test(x.added) && !Number.isNaN(Date.parse(x.added)), `${x.id}: added is a YYYY-MM-DD date`);
    assert.ok(x.title.trim().length > 10, `${x.id}: says what it does`);
    // schedule_message's id: book the check-in with it when the
    // experiment lands, and put the id here (never all zeros or repeated digits).
    assert.ok(
      /^[0-9a-f]{8}$/.test(x.reminder) && !/^([0-9a-f])\1{7}$/.test(x.reminder),
      `${x.id}: reminder "${x.reminder}" must be a real 8-hex schedule id, not a repeated-digit placeholder`,
    );
  }
});

test('experiments: user-facing name, title and What it does stay crisp, fork-safe and free of internal paths', () => {
  for (const x of EXPERIMENTS) {
    const bytes = Buffer.byteLength(x.does, 'utf8');
    assert.ok(bytes <= 2000, `${x.id}: "## What it does" is ${bytes} bytes (cap 2000; it renders in Settings > Experiments and the public site)`);
    const userText = `${x.name}\n${x.title}\n${x.does}`;
    assert.doesNotMatch(userText, /\bMike\b/, `${x.id}: user-facing experiment text must not name Mike`);
    assert.doesNotMatch(userText, /—/, `${x.id}: user-facing experiment text must not use em dashes`);
    assert.doesNotMatch(userText, /\b[\w./-]+\.(ts|rs)\b|\bAPI\s+\d+\b/, `${x.id}: user-facing experiment text must not cite internal .ts/.rs paths or API numbers`);
  }
});

test('experiments: every backticked repo path in Lives in and Taking it out exists on disk', () => {
  const missing: string[] = [];
  for (const x of EXPERIMENTS) {
    const text = `${x.livesIn}\n${x.takingOut}`;
    for (const m of text.matchAll(/`([^`]+)`/g)) {
      const token = m[1];
      if (!REPO_PREFIXES.some((prefix) => token.startsWith(prefix))) continue;
      if (/[*<\s]|\.\.\./.test(token)) continue;
      const target = path.join(REPO, token.replace(/\/$/, ''));
      if (!fs.existsSync(target)) missing.push(`${x.id}: \`${token}\``);
    }
  }
  assert.deepEqual(missing, [], `broken repo paths in experiment docs: ${missing.join(', ')}`);
});

test("experiments: runner.json's switch wins over the default, read afresh each time", () => {
  const home = tmpDir();
  assert.equal(experimentOn(home, 'keepAwake'), false);
  fs.writeFileSync(path.join(home, 'runner.json'), JSON.stringify({ experiments: { keepAwake: true } }));
  assert.equal(experimentOn(home, 'keepAwake'), true);
  fs.writeFileSync(path.join(home, 'runner.json'), JSON.stringify({ experiments: { keepAwake: 'yes' } }));
  assert.equal(experimentOn(home, 'keepAwake'), false, 'only a true or false counts');
});

test('experiments: experimentOn calls in runner/src and experiment files match bidirectionally', () => {
  const ids = new Set(EXPERIMENTS.map((x) => x.id));
  const src = path.join(REPO, 'runner', 'src');
  const runnerFiles = walkFiles(src, ['.ts']);
  const constants = new Map<string, string>();
  for (const file of runnerFiles) {
    const text = fs.readFileSync(file, 'utf8');
    for (const m of text.matchAll(/\bconst\s+([A-Z][A-Z0-9_]+)\s*=\s*'([a-z][a-zA-Z0-9]*)'/g)) {
      constants.set(m[1], m[2]);
    }
  }
  const runnerUsed = new Set<string>();
  for (const file of runnerFiles) {
    const text = fs.readFileSync(file, 'utf8');
    for (const m of text.matchAll(/experimentOn\([^,()]+,\s*'(\w+)'\)/g)) runnerUsed.add(m[1]);
    for (const m of text.matchAll(/experimentOn\([^,()]+,\s*([A-Z][A-Z0-9_]+)\)/g)) {
      const resolved = constants.get(m[1]);
      if (resolved) runnerUsed.add(resolved);
    }
  }
  assert.ok(runnerUsed.size >= 1, 'found the calls');
  for (const id of runnerUsed) assert.ok(ids.has(id), `experimentOn(..., '${id}') has no src/experiments/${id}.md`);

  const desktopTexts = walkFiles(path.join(REPO, 'desktop'), ['.rs']).map((f) => fs.readFileSync(f, 'utf8'));
  const unused: string[] = [];
  for (const id of ids) {
    const inRunner = runnerUsed.has(id);
    const inDesktop = desktopTexts.some((t) => t.includes(`"${id}"`));
    if (!inRunner && !inDesktop) unused.push(id);
  }
  assert.deepEqual(unused, [], `experiments without any runner experimentOn() or desktop reference: ${unused.join(', ')}`);
});

test("experiments: a file's name is its id", () => {
  for (const f of fs.readdirSync(EXPERIMENTS_DIR).filter((f) => f.endsWith('.md'))) {
    assert.equal(parseExperiment(fs.readFileSync(path.join(EXPERIMENTS_DIR, f), 'utf8'), f).id, f.slice(0, -3));
  }
});

test('experiments: a file missing a section or carrying an unknown section throws', () => {
  assert.throws(() => parseExperiment('---\nid: x\nname: X\ntitle: Does a thing\nadded: 2026-11-07\non: false\nreminder: 12345678\n---\n\n## What it does\n\nA thing.\n', 'x.md'), /x\.md: has no "## Lives in"/);
  assert.throws(
    () => parseExperiment('---\nid: x\nname: X\ntitle: Does a thing\nadded: 2026-11-07\non: false\nreminder: 12345678\n---\n\n## What it does\n\nA thing.\n\n## Limits\n\nExtra.\n\n## Lives in\n\n`a.ts`\n\n## Taking it out\n\nDelete it.\n', 'x.md'),
    /x\.md: unknown section "## Limits"/,
  );
});
