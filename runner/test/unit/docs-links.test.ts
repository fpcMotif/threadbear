// Every relative markdown link in tracked docs resolves to an existing file
// or directory in the repo. Prevents dead links from accumulating when docs
// are moved, split, or deleted.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const REPO = path.resolve(import.meta.dirname, '..', '..', '..');

const IGNORED_SCHEME = /^(?:https?:\/\/|mailto:|threadbear:|review:|thread:|button:)/i;

export type RelativeLink = {
  line: number;
  raw: string;
  target: string;
};

/** Replace fenced code blocks with blank lines while preserving line count. */
function stripFencedCodeBlocks(markdown: string): string {
  const lines = markdown.split(/\r?\n/);
  let fenceChar: string | null = null;
  let fenceLen = 0;

  return lines
    .map((line) => {
      if (fenceChar === null) {
        const open = /^[ \t]*(?:>[ \t]*)*(`{3,}|~{3,})/.exec(line);
        if (open) {
          fenceChar = open[1]![0]!;
          fenceLen = open[1]!.length;
          return '';
        }
        return line;
      }
      const closeRe = new RegExp(`^[ \\t]*(?:>[ \\t]*)*${fenceChar}{${fenceLen},}[ \\t]*$`);
      if (closeRe.test(line)) {
        fenceChar = null;
        fenceLen = 0;
      }
      return '';
    })
    .join('\n');
}

/** Blank out CommonMark inline code spans while preserving newlines and labels. */
function stripInlineCodeSpans(text: string): string {
  let out = '';
  let i = 0;
  while (i < text.length) {
    if (text[i] !== '`') {
      out += text[i];
      i++;
      continue;
    }
    let ticks = 0;
    while (i + ticks < text.length && text[i + ticks] === '`') ticks++;

    // Inline code spans never cross a blank line.
    const paraBreak = text.indexOf('\n\n', i + ticks);
    const limit = paraBreak === -1 ? text.length : paraBreak;

    let close = -1;
    let j = i + ticks;
    while (j < limit) {
      if (text[j] !== '`') {
        j++;
        continue;
      }
      let run = 0;
      while (j + run < limit && text[j + run] === '`') run++;
      if (run === ticks) {
        close = j;
        break;
      }
      j += run;
    }

    if (close === -1) {
      out += text.slice(i, i + ticks);
      i += ticks;
    } else {
      out += text.slice(i, close + ticks).replace(/[^\n]/g, ' ');
      i = close + ticks;
    }
  }
  return out;
}

function parseDestination(rawDest: string): string {
  const trimmed = rawDest.trim();
  if (trimmed.startsWith('<')) {
    const end = trimmed.indexOf('>');
    if (end > 1) return trimmed.slice(1, end).trim();
  }
  // Drop optional markdown link title after whitespace: `path/to/file.md "Title"`.
  const ws = trimmed.search(/\s/);
  return ws === -1 ? trimmed : trimmed.slice(0, ws);
}

function isIgnoredTarget(raw: string): boolean {
  if (!raw || raw.startsWith('#')) return true;
  if (IGNORED_SCHEME.test(raw)) return true;
  if (raw.includes('...') || /^\/path(?:\/|$)/.test(raw)) return true;
  return false;
}

/** Extract all relative file/directory markdown links with 1-based line numbers. */
export function extractRelativeLinks(markdown: string): RelativeLink[] {
  const stripped = stripInlineCodeSpans(stripFencedCodeBlocks(markdown));
  const out: RelativeLink[] = [];

  // Matches `[label](destination)` (including `![alt](destination)`).
  // Allow one level of balanced parentheses inside the destination.
  const linkRe = /\[[^\]\n]*\]\(((?:[^()\n]+|\([^()\n]*\))+)\)/g;
  for (const m of stripped.matchAll(linkRe)) {
    const dest = parseDestination(m[1]!);
    if (isIgnoredTarget(dest)) continue;
    const withoutFrag = dest.split('#')[0]!.split('?')[0]!;
    if (!withoutFrag || isIgnoredTarget(withoutFrag)) continue;
    let decoded = withoutFrag;
    try {
      decoded = decodeURIComponent(withoutFrag);
    } catch {
      // Keep raw target if malformed percent-encoding so existence check catches it.
    }
    const line = stripped.slice(0, m.index).split('\n').length;
    out.push({ line, raw: dest, target: decoded });
  }
  return out;
}

function trackedMarkdownFiles(): string[] {
  const listed = spawnSync('git', ['ls-files'], { cwd: REPO, encoding: 'utf8' });
  assert.equal(listed.status, 0, listed.stderr);
  return listed.stdout
    .split(/\r?\n/)
    .filter(Boolean)
    .filter((f) => /\.md$/i.test(f))
    .filter((f) => !f.startsWith('desktop/vendor/') && !f.split('/').includes('node_modules'))
    .sort();
}

test('extractRelativeLinks ignores code, external/app schemes, anchors, and placeholders while catching real links', () => {
  const sample = [
    'See [Security](SECURITY.md), [`protocol.ts`](runner/src/protocol.ts#L10 "types"), and [dir](runner/src/experiments/).',
    'Ignored inline code `[dead](missing-inline.md)` and ``[dead2](missing-double.md)``.',
    '```markdown',
    '[fenced](missing-fenced.md)',
    '```',
    '~~~',
    '[tilde](missing-tilde.md)',
    '~~~',
    '[web](https://example.com) [http](http://localhost:8080) [mail](mailto:a@b.c) [hash](#section)',
    '[app](threadbear://sign-in) [rev](review:123) [thr](thread:abc) [btn](button:demo1)',
    '[placeholder](/path/to/file.md) [ellipsis](docs/.../foo.md) [dots](...)',
    '[broken](../nope.md)',
  ].join('\n');

  assert.deepEqual(extractRelativeLinks(sample), [
    { line: 1, raw: 'SECURITY.md', target: 'SECURITY.md' },
    { line: 1, raw: 'runner/src/protocol.ts#L10', target: 'runner/src/protocol.ts' },
    { line: 1, raw: 'runner/src/experiments/', target: 'runner/src/experiments/' },
    { line: 12, raw: '../nope.md', target: '../nope.md' },
  ]);
});

test('every relative markdown link in tracked docs resolves to an existing file or directory', () => {
  const files = trackedMarkdownFiles();
  assert.ok(files.length >= 20, `expected at least 20 tracked markdown files, found ${files.length}`);
  assert.ok(files.includes('SECURITY.md'), 'SECURITY.md must be checked');
  assert.ok(files.includes('docs/protocol/patches.md'), 'docs/protocol/patches.md must be checked');

  const broken: string[] = [];
  let checked = 0;

  for (const relFile of files) {
    const absFile = path.join(REPO, relFile);
    const text = fs.readFileSync(absFile, 'utf8');
    for (const link of extractRelativeLinks(text)) {
      checked++;
      const resolved = path.resolve(path.dirname(absFile), link.target);
      const insideRepo = resolved === REPO || resolved.startsWith(REPO + path.sep);
      if (!insideRepo || !fs.existsSync(resolved)) {
        broken.push(`${relFile}:${link.line} -> ${link.raw}`);
      }
    }
  }

  assert.ok(checked >= 30, `expected at least 30 relative doc links to be verified, found ${checked}`);
  assert.deepEqual(broken, [], 'fix or remove broken relative links in tracked markdown docs');
});
