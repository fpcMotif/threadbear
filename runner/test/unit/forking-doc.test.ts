// docs/forking.md Section 1 lists every file that holds Mike's identifiers
// (iPhone team/app group, repo checks, Mac/Android bundle ids, Sentry DSNs,
// push relay URL and site links) for a fork shipping its own builds. A fork
// that changed iPhone ids by hand (9 Nov 2026) missed PushKey.swift and
// install-phone.sh, leaving the notification extension unable to open pushes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const REPO = path.resolve(import.meta.dirname, '..', '..', '..');

function sectionOne(): string {
  const doc = fs.readFileSync(path.join(REPO, 'docs', 'forking.md'), 'utf8');
  const start = doc.indexOf('## 1.');
  assert.ok(start >= 0, 'docs/forking.md has Section 1');
  const end = doc.indexOf('\n## 2.', start);
  return end >= 0 ? doc.slice(start, end) : doc.slice(start);
}

function iPhoneRow(): string {
  const row = sectionOne().split('\n').find((l) => l.startsWith('| iPhone bundle ids, app group, team |'));
  assert.ok(row, "forking.md's iPhone row");
  return row;
}

// Tracked files under ios/ with the team id or the app group in them, apart
// from Mike's own App Store listing and notes.
function filesWith(pattern: string): string[] {
  const r = spawnSync('git', ['grep', '-l', '-I', '-E', '-e', pattern, '--', 'ios', ':!ios/appstore', ':!*.md'], { cwd: REPO, encoding: 'utf8' });
  assert.ok(r.status === 0 || r.status === 1, r.stderr);
  return r.stdout.split('\n').filter(Boolean);
}

function hasNonCommentMatch(relPath: string, re: RegExp): boolean {
  const full = path.join(REPO, relPath);
  if (!fs.existsSync(full)) return false;
  let lines = fs.readFileSync(full, 'utf8').split(/\r?\n/);
  if (relPath.endsWith('.rs')) {
    const testStart = lines.findIndex((line) => /^\s*#\[cfg\(test\)\]/.test(line));
    if (testStart >= 0) lines = lines.slice(0, testStart);
  }
  const hashComments = /\.(sh|yml|yaml|toml|py)$/.test(relPath);
  for (const raw of lines) {
    const trimmed = raw.trim();
    if (trimmed.startsWith('//') || trimmed.startsWith('/*') || trimmed.startsWith('* ') || trimmed === '*') continue;
    if (hashComments && trimmed.startsWith('#')) continue;
    const code = raw.replace(/(?<!:)\/\/.*$/, '');
    if (re.test(code)) return true;
  }
  return false;
}

function repoFilesWithCodeMatch(re: RegExp, extraPathspecs: readonly string[] = []): string[] {
  const r = spawnSync(
    'git',
    [
      'grep', '-l', '-I', '-E', '-e', re.source, '--',
      '.',
      ':!*.md', ':!docs/**', ':!**/test/**', ':!**/tests/**', ':!**/*.test.*',
      ':!ios/appstore/**', ':!site/public/**', ':!site/src/**', ':!site/changelog/**',
      ':!mock-runner/**', ':!features/**', ':!shared/stories/**',
      ':!runner/box/spike/**', ':!desktop/vendor/**',
      ':!package-lock.json', ':!**/package-lock.json', ':!**/Cargo.lock', ':!**/yarn.lock',
      ...extraPathspecs,
    ],
    { cwd: REPO, encoding: 'utf8' },
  );
  assert.ok(r.status === 0 || r.status === 1, r.stderr);
  return r.stdout.split('\n').filter(Boolean).filter((f) => hasNonCommentMatch(f, re));
}

function namedInSectionOne(sec1: string, relPath: string): boolean {
  if (sec1.includes(`\`${relPath}\``)) return true;
  for (const m of sec1.matchAll(/`([^`]+\/)`/g)) {
    if (relPath.startsWith(m[1])) return true;
  }
  return false;
}

test("forking.md's iPhone row names every file with the team id or the app group", () => {
  const row = iPhoneRow();
  const files = [...new Set([...filesWith('4DTAZSZL6B'), ...filesWith(String.raw`group\.com\.mikecann\.threadbear`)])];
  assert.ok(files.includes('ios/ThreadbearKit/Sources/ThreadbearKit/PushKey.swift'), 'the search finds them');
  const missing = files.filter((f) => !row.includes(`\`${f}\``));
  assert.deepEqual(missing, [], `name these in docs/forking.md's iPhone row: ${missing.join(', ')}`);
});

test("forking.md's iPhone row names every iPhone script that names the app", () => {
  const row = iPhoneRow();
  const r = spawnSync('git', ['grep', '-l', '-I', '-E', '-e', String.raw`com\.mikecann\.threadbear([^.a-zA-Z]|$)|4DTAZSZL6B`, '--', 'ios/scripts'], { cwd: REPO, encoding: 'utf8' });
  const files = r.stdout.split('\n').filter(Boolean);
  assert.ok(files.includes('ios/scripts/install-phone.sh'), 'the search finds them');
  const missing = files.filter((f) => !row.includes(`\`${f}\``));
  assert.deepEqual(missing, [], `name these in docs/forking.md's iPhone row: ${missing.join(', ')}`);
});

// And what it names is still there.
test("every file forking.md's iPhone row names exists", () => {
  const named = [...iPhoneRow().matchAll(/`(ios\/[^`]+)`/g)].map((m) => m[1]!);
  assert.ok(named.length >= 8);
  const gone = named.filter((f) => !fs.existsSync(path.join(REPO, f.replace(/\/$/, ''))));
  assert.deepEqual(gone, []);
});

test('forking.md Section 1 names every non-test file holding Mike-specific identifiers', () => {
  const sec1 = sectionOne();
  const checks: readonly { label: string; re: RegExp; extra?: readonly string[]; expectAtLeast: number }[] = [
    { label: 'mikecann/threadbear', re: /mikecann\/threadbear/, expectAtLeast: 5 },
    // Kotlin source files declare the `com.mikerosoft.threadbear` package namespace;
    // `android-native/app/build.gradle.kts` owns the applicationId and namespace.
    { label: 'com.mikerosoft.threadbear', re: /com\.mikerosoft\.threadbear/, extra: [':!android-native/**/*.kt'], expectAtLeast: 5 },
    { label: 'ingest.us.sentry.io', re: /ingest\.us\.sentry\.io/, expectAtLeast: 3 },
    { label: 'impartial-hound-393', re: /impartial-hound-393/, expectAtLeast: 1 },
    { label: 'threadbear.mikecann.app', re: /threadbear\.mikecann\.app/, expectAtLeast: 4 },
  ];
  const missing: string[] = [];
  for (const { label, re, extra, expectAtLeast } of checks) {
    const files = repoFilesWithCodeMatch(re, extra);
    assert.ok(files.length >= expectAtLeast, `expected at least ${expectAtLeast} files for ${label}, found ${files.length}`);
    for (const file of files) {
      if (!namedInSectionOne(sec1, file)) missing.push(`${label}: ${file}`);
    }
  }
  assert.deepEqual(missing, [], `name these in docs/forking.md Section 1: ${missing.join(', ')}`);
});

test('every non-doc repo path named in docs/forking.md Section 1 exists', () => {
  const sec1 = sectionOne();
  const prefixes = [
    'runner/', 'desktop/', 'convex/', 'web/', 'features/', 'ios/', 'android-native/',
    'site/', 'scripts/', 'shared/', 'relay/', '.github/', '.threadbear/', 'README.md',
  ];
  const gone: string[] = [];
  for (const m of sec1.matchAll(/`([^`]+)`/g)) {
    const token = m[1];
    if (!prefixes.some((p) => token.startsWith(p))) continue;
    if (/[*<\s]/.test(token)) continue;
    if (!fs.existsSync(path.join(REPO, token.replace(/\/$/, '')))) gone.push(token);
  }
  assert.deepEqual(gone, [], `stale paths in docs/forking.md Section 1: ${gone.join(', ')}`);
});
