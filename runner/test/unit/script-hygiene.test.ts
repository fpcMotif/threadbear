// Mechanical guards for repo script hygiene, private fixtures, screenshots,
// e2e cost/home safety, desktop release/dep pins, Windows test lists,
// perf-lock usage, fuzz-agent command sync, and live-runner tb restart refusal.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { tmpDir } from '../helpers/tmp.ts';
import { dataDirFor } from '../../src/platform.ts';

const REPO = path.resolve(import.meta.dirname, '..', '..', '..');
const TB = path.join(REPO, 'runner', 'bin', 'tb');
const SKIP_DIRS = new Set(['node_modules', '.build', 'target', '.git', 'vendor']);

function rel(file: string): string {
  return path.relative(REPO, file).split(path.sep).join('/');
}

function walkFiles(dir: string, exts?: Set<string>): string[] {
  if (!fs.existsSync(dir)) return [];
  const out: string[] = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(e.name)) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walkFiles(full, exts));
    else if (!exts || exts.has(path.extname(e.name))) out.push(full);
  }
  return out.sort();
}

function stripLineComments(text: string, ext: string): string[] {
  const hash = ext === '.sh' || ext === '.zsh' || ext === '.pl' || ext === '.py' || ext === '.yml' || ext === '.yaml' || ext === '.toml';
  return text.split(/\r?\n/).map((line) => {
    if (hash) return /^\s*#/.test(line) ? '' : line;
    return /^\s*(\/\/|\/\*|\*(\s|\/|$))/.test(line) ? '' : line.replace(/\s\/\/\s.*$/, '');
  });
}

// (a) No bare pkill / killall in repo scripts or runner/src.
const PKILL_ALLOWED: Record<string, { why: string; okLine: (line: string) => boolean }> = {
  'desktop/scripts/film.sh': {
    why: 'stops an orphaned remote hold.pl anchored to its unique $base path when hold.pl blocks before writing a pidfile',
    okLine: (l) => /pkill -f (?:'\^perl desktop\/scripts\/film\/hold\.pl \$base '|"\$pat")/.test(l),
  },
  'scripts/nightly-fuzz.sh': {
    why: 'stops OpenCode detached daemon anchored specifically to the isolated $oc_home/bin/opencode binary',
    okLine: (l) => /stop_opencode\(\)\s*\{\s*pkill -f "\$oc_home\/bin\/opencode"/.test(l),
  },
};

test('repo scripts and runner/src do not invoke pkill or killall outside anchored exceptions', () => {
  const roots = ['scripts', 'runner/scripts', 'desktop/scripts', 'ios/scripts', 'runner/src'];
  const exts = new Set(['.sh', '.zsh', '.pl', '.py', '.ts', '.mjs', '.js', '.cjs']);
  const bad: string[] = [];
  for (const root of roots) {
    for (const file of walkFiles(path.join(REPO, root), exts)) {
      const f = rel(file);
      const lines = stripLineComments(fs.readFileSync(file, 'utf8'), path.extname(file));
      lines.forEach((line, i) => {
        // Match command-position invocations (including inside remote ssh strings like `; pkill ...`)
        // or JS spawn/exec calls, ignoring plain echo help strings like "(never pkill: ...)".
        const isShellCall = /(?:^|[;&|({`"']\s*)(?:pkill|killall)\b/.test(line) && !/^\s*echo\s/.test(line);
        const isJsCall = /\b(?:execFile|execFileSync|spawn|spawnSync|exec|execSync)\(\s*['"`](?:pkill|killall)\b/.test(line);
        if (!isShellCall && !isJsCall) return;
        const allowed = PKILL_ALLOWED[f];
        if (!allowed || !allowed.okLine(line)) bad.push(`${f}:${i + 1}: ${line.trim()}`);
      });
    }
  }
  assert.deepEqual(bad, [], 'kill tracked PIDs instead of pkill/killall');
  // Ensure nightly-fuzz.sh no longer uses Homebrew-hostile `pkill -P`.
  const fuzz = stripLineComments(fs.readFileSync(path.join(REPO, 'scripts/nightly-fuzz.sh'), 'utf8'), '.sh').join('\n');
  assert.doesNotMatch(fuzz, /pkill\s+(?:-\w+\s+)*-P\b/, 'never use pkill -P (use ps/awk child lookup)');
});

// (b) No `git add -A` or `git add --all` in non-test repo scripts or runner/src.
const GIT_ADD_ALL_ALLOWED: Record<string, string> = {
  'scripts/check-remote.sh': 'commit_copy() runs git init on a brand-new temp rsync copy, never a real or shared checkout',
};

test('non-test repo scripts and runner/src never run git add -A or git add --all', () => {
  const roots = ['scripts', 'runner/scripts', 'desktop/scripts', 'ios/scripts', 'runner/src'];
  const exts = new Set(['.sh', '.zsh', '.pl', '.py', '.ts', '.mjs', '.js', '.cjs']);
  const bad: string[] = [];
  for (const root of roots) {
    for (const file of walkFiles(path.join(REPO, root), exts)) {
      const f = rel(file);
      const lines = stripLineComments(fs.readFileSync(file, 'utf8'), path.extname(file));
      lines.forEach((line, i) => {
        if (!/\bgit\b[^\n]*\badd\b[^\n]*(?:\s-A(?:\s|$|['";&|\\])|\s--all(?:\s|$|['";&|\\]))/.test(line)) return;
        if (!(f in GIT_ADD_ALL_ALLOWED)) bad.push(`${f}:${i + 1}: ${line.trim()}`);
      });
    }
  }
  assert.deepEqual(bad, [], 'stage explicit paths by name instead of git add -A / --all');
  // Verify the single allowlisted call really is inside commit_copy after git init.
  const checkRemote = fs.readFileSync(path.join(REPO, 'scripts/check-remote.sh'), 'utf8');
  assert.match(checkRemote, /commit_copy\(\)\s*\{[\s\S]{0,400}git init[\s\S]{0,200}add -A/);
});

// (c) No tracked private fixtures, personal /Users/m5-mike leaks, or stray screenshots.
const ALLOWED_IMAGE_PATTERNS = [
  /^site\/public\//,
  /^site\/scripts\/clips\//,
  /^docs\/readme\//,
  /^docs\/checkups\//,
  /^docs\/[^/]+-design\//,
  /^shared\//,
  /^ios\//,
  /^android-native\//,
  /^desktop\//,
  /^mock-runner\//,
  /^runner\/src\/recipes\//,
  /^features\/support\/sample\.png$/,
  /^web\/public\/icon\.png$/,
];

const PERSONAL_PATH_ALLOWED_DOCS = new Set(['docs/archive/step4-plan.md', 'docs/protocol/runners.md']);

test('no tracked private fixtures, personal machine paths, or stray screenshots', () => {
  const listed = spawnSync('git', ['ls-files'], { cwd: REPO, encoding: 'utf8' });
  assert.equal(listed.status, 0, listed.stderr);
  const tracked = listed.stdout.split(/\r?\n/).filter(Boolean);
  assert.ok(tracked.length > 100, 'git ls-files returned unexpectedly few files');

  const privateFixtures = tracked.filter((f) => /(?:^|\/)\.fixtures(?:\/|$)|(?:^|\/)tb-export/.test(f));
  assert.deepEqual(privateFixtures, [], 'private fixtures and tb-export dumps must stay out of git');

  const strayEvents = tracked.filter((f) => /(?:^|\/)events\.ndjson$/.test(f) && !/^(?:mock-runner\/fixtures|runner\/test\/fixtures)\//.test(f));
  assert.deepEqual(strayEvents, [], 'tracked events.ndjson transcripts belong only in mock-runner/fixtures/ or runner/test/fixtures/');

  const strayImages = tracked.filter((f) => /\.(?:png|jpg|jpeg|webp)$/i.test(f) && !ALLOWED_IMAGE_PATTERNS.some((p) => p.test(f)));
  assert.deepEqual(strayImages, [], 'delete stray screenshots before committing, or place product assets in an asset directory');

  // Build needle dynamically so this file does not match itself.
  const personalHome = ['/', 'Users', '/', 'm5-mike'].join('');
  const grep = spawnSync('git', ['grep', '-l', personalHome], { cwd: REPO, encoding: 'utf8' });
  assert.ok(grep.status === 0 || grep.status === 1, grep.stderr);
  const pathHits = grep.stdout
    .split(/\r?\n/)
    .filter(Boolean)
    .filter((f) => !f.startsWith('runner/test/unit/') && !PERSONAL_PATH_ALLOWED_DOCS.has(f));
  const nonCommentHits: string[] = [];
  for (const f of pathHits) {
    const lines = stripLineComments(fs.readFileSync(path.join(REPO, f), 'utf8'), path.extname(f));
    if (lines.some((l) => l.includes(personalHome))) nonCommentHits.push(f);
  }
  assert.deepEqual(nonCommentHits, [], 'personal home paths must never appear in non-comment code or fixtures');
});

// (d) E2E test hygiene: never defaultHome(), never hardcoded opus/sonnet.
test('e2e tests use temp dirs and cheap models, never defaultHome() or opus/sonnet', () => {
  const e2eFiles = walkFiles(path.join(REPO, 'runner/test/e2e'), new Set(['.ts'])).filter((f) => f.endsWith('.test.ts'));
  assert.ok(e2eFiles.length >= 5, 'expected e2e test files in runner/test/e2e/');
  const badHome: string[] = [];
  const badModel: string[] = [];
  for (const file of e2eFiles) {
    const f = rel(file);
    const lines = stripLineComments(fs.readFileSync(file, 'utf8'), '.ts');
    lines.forEach((line, i) => {
      if (/\bdefaultHome\s*\(|Library\/Application Support\/Threadbear/.test(line)) badHome.push(`${f}:${i + 1}: ${line.trim()}`);
      if (/\b(?:claude-)?(?:opus|sonnet)\b/i.test(line)) badModel.push(`${f}:${i + 1}: ${line.trim()}`);
    });
  }
  assert.deepEqual(badHome, [], 'e2e tests must use a temp data dir, never defaultHome()');
  assert.deepEqual(badModel, [], 'e2e tests must use cheap models (haiku / luna / free models), never opus or sonnet');
});

// (e) Desktop release feature & dependency pin guards.
test('desktop release builds exclude automation/frame-stats defaults and pin gpui/cef/alacritty_terminal exactly', () => {
  for (const manifest of ['desktop/gpui/Cargo.toml', 'desktop/dock/Cargo.toml']) {
    const text = fs.readFileSync(path.join(REPO, manifest), 'utf8');
    const featuresSection = text.split(/^\[features\]\s*$/m)[1]?.split(/^\[/m)[0] ?? '';
    const defaultLine = /^\s*default\s*=\s*\[([^\]]*)\]/m.exec(featuresSection);
    if (defaultLine) {
      assert.doesNotMatch(defaultLine[1]!, /"(?:automation|frame-stats)"/, `${manifest} default features must never enable automation or frame-stats`);
    }
  }

  for (const file of [
    'desktop/scripts/make-bundle.sh',
    'desktop/scripts/install-app.sh',
    'desktop/scripts/stage-update.sh',
    '.github/workflows/mac-release.yml',
  ]) {
    const lines = stripLineComments(fs.readFileSync(path.join(REPO, file), 'utf8'), path.extname(file));
    for (const [i, line] of lines.entries()) {
      assert.doesNotMatch(line, /--all-features\b/, `${file}:${i + 1} must never pass --all-features`);
      assert.doesNotMatch(line, /--features(?:=|\s+)[^\n]*\bautomation\b/, `${file}:${i + 1} must never pass --features automation`);
      assert.doesNotMatch(line, /\b(?:FEATURES|features)=[^\n]*\bautomation\b/, `${file}:${i + 1} must never set automation in FEATURES`);
    }
  }

  // Every non-vendor desktop/**/Cargo.toml crates.io dep on gpui*, cef*, or
  // alacritty_terminal must use an exact `=` pin.
  const cargoTomls = walkFiles(path.join(REPO, 'desktop'), new Set(['.toml'])).filter((f) => path.basename(f) === 'Cargo.toml');
  const unpinned: string[] = [];
  let checkedPins = 0;
  for (const file of cargoTomls) {
    const f = rel(file);
    const lines = stripLineComments(fs.readFileSync(file, 'utf8'), '.toml');
    lines.forEach((line, i) => {
      const m = /^\s*(gpui[a-z0-9_-]*|cef[a-z0-9_-]*|alacritty_terminal)\s*=\s*(.+)$/.exec(line);
      if (!m) return;
      const rhs = m[2]!.trim();
      // Local path overrides under desktop/vendor/ are not crates.io version specs.
      if (/\bpath\s*=/.test(rhs)) return;
      const ver = /^"([^"]+)"/.exec(rhs)?.[1] ?? /\bversion\s*=\s*"([^"]+)"/.exec(rhs)?.[1];
      if (!ver) return;
      checkedPins++;
      if (!/^=\d+\.\d+\.\d+/.test(ver)) unpinned.push(`${f}:${i + 1}: ${m[1]} = ${ver}`);
    });
  }
  assert.ok(checkedPins >= 5, `expected at least 5 pinned gpui/cef/alacritty_terminal deps, found ${checkedPins}`);
  assert.deepEqual(unpinned, [], 'gpui*, cef* and alacritty_terminal crates.io dependencies must use exact "=" version pins');
});

// (f) Cross-platform validation of Windows test manifests.
test('runner/test/windows-*.txt only list existing runner/test/unit/*.test.ts files without duplicates', () => {
  const unitDir = path.join(REPO, 'runner/test/unit');
  const existing = new Set(fs.globSync('**/*.test.ts', { cwd: unitDir }).map((f) => f.split(path.sep).join('/')));
  for (const listName of ['windows-known-failing.txt', 'windows-update-gate.txt']) {
    const entries = fs
      .readFileSync(path.join(REPO, 'runner/test', listName), 'utf8')
      .split(/\r?\n/)
      .map((l) => l.replace(/#.*/, '').trim())
      .filter(Boolean);
    assert.ok(entries.length > 0, `${listName} should not be empty`);
    const missing = entries.filter((name) => !existing.has(name));
    assert.deepEqual(missing, [], `${listName} references missing unit test files`);
    const dups = entries.filter((name, i) => entries.indexOf(name) !== i);
    assert.deepEqual(dups, [], `${listName} contains duplicate entries`);
  }
});

// (g) Perf tools take the perf lock, and nothing invokes `npx cucumber-js`.
test('every perf/ab tool calls ensurePerfLock, and no script/workflow invokes npx cucumber-js', () => {
  const toolsDir = path.join(REPO, 'features/tools');
  const perfTools = fs
    .readdirSync(toolsDir)
    .filter((name) => /(?:^|-)(?:perf|ab)\.(?:ts|mjs)$/.test(name) && name !== 'perf-lock.ts')
    .sort();
  assert.ok(perfTools.length >= 10, `expected at least 10 perf/ab tools in features/tools/, found ${perfTools.length}`);
  const missingLock = perfTools.filter((name) => !/\bensurePerfLock\s*\(/.test(fs.readFileSync(path.join(toolsDir, name), 'utf8')));
  assert.deepEqual(missingLock, [], 'every perf/ab tool in features/tools/ must call ensurePerfLock()');

  const cucumberHits: string[] = [];
  for (const area of ['features', 'desktop/scripts', 'scripts', '.github']) {
    for (const file of walkFiles(path.join(REPO, area))) {
      if (file.endsWith('.md')) continue;
      const lines = stripLineComments(fs.readFileSync(file, 'utf8'), path.extname(file));
      lines.forEach((line, i) => {
        if (/\bnpx\s+cucumber-js\b/.test(line)) cucumberHits.push(`${rel(file)}:${i + 1}: ${line.trim()}`);
      });
    }
  }
  assert.deepEqual(cucumberHits, [], 'never invoke `npx cucumber-js` (use local node_modules/.bin/cucumber-js or npm test)');
});

// (h) Fuzz-agent prompt commands match fuzz-agent.mjs ALLOWED (no dupes) and automation.rs.
test('every command documented in fuzz-agent-prompt.md exists in fuzz-agent.mjs ALLOWED (without duplicates) and automation.rs', () => {
  const prompt = fs.readFileSync(path.join(REPO, 'features/tools/fuzz-agent-prompt.md'), 'utf8');
  const documented = [...new Set([...prompt.matchAll(/\{"cmd":"([a-z0-9-]+)"/g)].map((m) => m[1]!))].sort();
  assert.ok(documented.length >= 15, `expected at least 15 documented commands in fuzz-agent-prompt.md, found ${documented.length}`);

  const fuzzSrc = fs.readFileSync(path.join(REPO, 'features/tools/fuzz-agent.mjs'), 'utf8');
  const setMatch = /const ALLOWED = new Set\(\[([\s\S]*?)\]\)/.exec(fuzzSrc);
  assert.ok(setMatch, 'could not locate ALLOWED Set in features/tools/fuzz-agent.mjs');
  const allowedList = [...setMatch[1]!.matchAll(/'([a-zA-Z0-9-]+)'/g)].map((m) => m[1]!);
  const duplicates = allowedList.filter((c, i) => allowedList.indexOf(c) !== i);
  assert.deepEqual(duplicates, [], 'features/tools/fuzz-agent.mjs ALLOWED must not contain duplicate commands');
  const allowed = new Set(allowedList);

  const automationSrc = fs.readFileSync(path.join(REPO, 'desktop/gpui/src/automation.rs'), 'utf8');
  const matchIdx = automationSrc.indexOf('match text(cmd, "cmd")');
  assert.ok(matchIdx > 0, 'could not find `match text(cmd, "cmd")` in desktop/gpui/src/automation.rs');
  const dispatchBody = automationSrc.slice(matchIdx);

  const missingAllowed = documented.filter((c) => !allowed.has(c));
  assert.deepEqual(missingAllowed, [], 'commands documented in fuzz-agent-prompt.md must be in fuzz-agent.mjs ALLOWED');

  const missingAutomation = documented.filter((c) => !new RegExp(`"${c}"`).test(dispatchBody));
  assert.deepEqual(missingAutomation, [], 'commands documented in fuzz-agent-prompt.md must be handled in desktop/gpui/src/automation.rs');
});

// (i) Runtime guard in runner/src/cli.ts: tb restart refuses inside a thread when targeting the live runner.
async function runTb(args: string[], extraEnv: Record<string, string>): Promise<{ code: number | null; out: string }> {
  const base: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(process.env)) if (!/^THREADB(EAR|ARE)_/.test(k)) base[k] = v;
  let out = '';
  const child = spawn(process.execPath, [TB, ...args], {
    env: { ...base, ...extraEnv },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (d) => (out += String(d)));
  child.stderr.on('data', (d) => (out += String(d)));
  const code = await new Promise<number | null>((resolve) => child.once('exit', (c) => resolve(c)));
  return { code, out };
}

test('tb restart refuses inside a thread when targeting the live runner and prints the exact terminal command', async () => {
  const fakeHome = tmpDir();
  const appData = path.join(fakeHome, 'AppData', 'Roaming');
  const liveDir = dataDirFor({ home: fakeHome, env: { APPDATA: appData } });
  fs.mkdirSync(liveDir, { recursive: true });
  const env = {
    HOME: fakeHome,
    USERPROFILE: fakeHome,
    APPDATA: appData,
    THREADBEAR_THREAD_ID: '11111111-2222-3333-4444-555555555555',
  };

  const r1 = await runTb(['restart', '--reason', 'new release'], env);
  assert.equal(r1.code, 1, r1.out);
  assert.match(r1.out, /would restart the live runner/i);
  assert.match(r1.out, /Ask the user to run it from a terminal:/);
  assert.match(r1.out, /^ {2}tb restart --reason 'new release'$/m);

  // Even --force is refused from inside a thread when targeting the live runner.
  const r2 = await runTb(['restart', '--now', '--force'], env);
  assert.equal(r2.code, 1, r2.out);
  assert.match(r2.out, /would restart the live runner/i);
  assert.match(r2.out, /\btb restart --now --force\b/);
});
