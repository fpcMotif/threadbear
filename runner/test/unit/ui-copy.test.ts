// UI copy hygiene across iOS, Android and Web: no em dashes in non-comment,
// non-test UI strings and no eyebrow/kicker labels or styles in UI code.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const REPO = path.resolve(import.meta.dirname, '..', '..', '..');
const SKIP_DIRS = new Set(['node_modules', '.build', 'build', 'dist', '.git']);

interface ScanRoot {
  dir: string;
  exts: Set<string>;
}

const UI_ROOTS: ScanRoot[] = [
  { dir: 'ios/Threadbear', exts: new Set(['.swift']) },
  { dir: 'android-native/app/src/main', exts: new Set(['.kt', '.xml']) },
  { dir: 'web/src', exts: new Set(['.ts', '.tsx', '.css']) },
];

function rel(file: string): string {
  return path.relative(REPO, file).split(path.sep).join('/');
}

function listUiFiles(): string[] {
  const out: string[] = [];
  const walk = (dir: string, exts: Set<string>) => {
    if (!fs.existsSync(dir)) return;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (SKIP_DIRS.has(e.name)) continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full, exts);
      else if (exts.has(path.extname(e.name)) && !/\.(?:test|spec)\.[a-z]+$/.test(e.name) && e.name !== 'pele.js') {
        // Under Android, only scan res/values* XML strings (skip vector/layout/manifest XML if needed,
        // or scan all XML since stripping <!-- --> comments keeps string values clean).
        out.push(full);
      }
    }
  };
  for (const r of UI_ROOTS) walk(path.join(REPO, r.dir), r.exts);
  return out.sort();
}

const EM_DASH = /—|\\u2014|\\u\{2014\}|&mdash;|&#8212;/i;

interface TokenHit {
  line: number;
  snippet: string;
}

/**
 * Strips comments and returns both the comment-free source and every string
 * literal (plus XML/JSX text) with its 1-based line number.
 */
export function scanUiSource(source: string, ext: string): { codeWithoutComments: string; literals: TokenHit[] } {
  if (ext === '.xml') {
    const cleaned = source.replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, ' '));
    const literals: TokenHit[] = [];
    cleaned.split(/\r?\n/).forEach((line, i) => {
      if (line.trim()) literals.push({ line: i + 1, snippet: line.trim() });
    });
    return { codeWithoutComments: cleaned, literals };
  }

  let codeWithoutComments = '';
  const literals: TokenHit[] = [];
  let i = 0;
  let line = 1;
  const n = source.length;
  const tripleQuoteLang = ext === '.swift' || ext === '.kt';

  while (i < n) {
    const ch = source[i]!;
    const next = source[i + 1];

    // Line comment
    if (ch === '/' && next === '/') {
      while (i < n && source[i] !== '\n') i++;
      continue;
    }
    // Block comment
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < n && !(source[i] === '*' && source[i + 1] === '/')) {
        if (source[i] === '\n') {
          codeWithoutComments += '\n';
          line++;
        }
        i++;
      }
      i += 2;
      continue;
    }
    // Triple-quoted Swift / Kotlin multiline string
    if (tripleQuoteLang && ch === '"' && next === '"' && source[i + 2] === '"') {
      const startLine = line;
      let buf = '"""';
      i += 3;
      while (i < n) {
        if (source[i] === '"' && source[i + 1] === '"' && source[i + 2] === '"') {
          buf += '"""';
          i += 3;
          break;
        }
        const c = source[i]!;
        if (c === '\n') line++;
        buf += c;
        i++;
      }
      codeWithoutComments += buf;
      literals.push({ line: startLine, snippet: buf });
      continue;
    }
    // Quoted strings (single quotes in Swift/Kotlin are char literals in Kotlin,
    // not strings in Swift where apostrophes can appear in raw/other places; only
    // treat single quotes and backticks as strings in TS/TSX/CSS).
    const isStringStart =
      ch === '"' ||
      ((ext === '.ts' || ext === '.tsx' || ext === '.css') && (ch === "'" || ch === '`'));
    if (isStringStart) {
      const quote = ch;
      const startLine = line;
      let buf = quote;
      i++;
      while (i < n) {
        const c = source[i]!;
        buf += c;
        if (c === '\\' && i + 1 < n) {
          const esc = source[i + 1]!;
          if (esc === '\n') line++;
          buf += esc;
          i += 2;
          continue;
        }
        if (c === '\n') line++;
        i++;
        if (c === quote) break;
      }
      codeWithoutComments += buf;
      literals.push({ line: startLine, snippet: buf });
      continue;
    }

    if (ch === '\n') line++;
    codeWithoutComments += ch;
    i++;
  }

  // Also capture JSX text nodes (outside quotes/comments) in .tsx files.
  if (ext === '.tsx') {
    codeWithoutComments.split(/\r?\n/).forEach((l, idx) => {
      if (EM_DASH.test(l)) literals.push({ line: idx + 1, snippet: l.trim() });
    });
  }

  return { codeWithoutComments, literals };
}

test('the UI copy scanner flags em dashes in strings/JSX/XML and ignores comments', () => {
  const sampleTsx = [
    '// Comment with an em dash — allowed',
    '/* Block comment with \\u2014 allowed */',
    'const ok = "Saved: 2 files";',
    'const bad1 = "Saved — 2 files";',
    'const bad2 = "Saved \\u2014 2 files";',
    'const jsx = <p>Hello — world</p>;',
  ].join('\n');
  const tsxRes = scanUiSource(sampleTsx, '.tsx');
  const tsxLines = [...new Set(tsxRes.literals.filter((h) => EM_DASH.test(h.snippet)).map((h) => h.line))].sort((a, b) => a - b);
  assert.deepEqual(tsxLines, [4, 5, 6]);

  const sampleSwift = [
    '// Comment — fine',
    'let a = "Plain text"',
    'let b = "Oops \\u{2014} dash"',
  ].join('\n');
  const swiftRes = scanUiSource(sampleSwift, '.swift');
  assert.deepEqual(
    swiftRes.literals.filter((h) => EM_DASH.test(h.snippet)).map((h) => h.line),
    [3],
  );

  const sampleXml = '<!-- comment — ok -->\n<string name="x">Bad &mdash; copy</string>';
  const xmlRes = scanUiSource(sampleXml, '.xml');
  assert.deepEqual(
    xmlRes.literals.filter((h) => EM_DASH.test(h.snippet)).map((h) => h.line),
    [2],
  );
});

test('no em dashes in non-comment, non-test UI strings across iOS, Android and Web', () => {
  const files = listUiFiles();
  assert.ok(files.length > 50, `expected > 50 UI source files across iOS/Android/Web, found ${files.length}`);
  const hits: string[] = [];
  for (const file of files) {
    const ext = path.extname(file);
    const { literals } = scanUiSource(fs.readFileSync(file, 'utf8'), ext);
    const seen = new Set<number>();
    for (const lit of literals) {
      if (!EM_DASH.test(lit.snippet) || seen.has(lit.line)) continue;
      seen.add(lit.line);
      hits.push(`${rel(file)}:${lit.line}: ${lit.snippet.slice(0, 120)}`);
    }
  }
  assert.deepEqual(hits, [], 'UI copy must not use em dashes (rewrite with a comma, colon, full stop, or brackets)');
});

test('no eyebrow or kicker labels/styles in non-comment, non-test UI code across iOS, Android and Web', () => {
  const files = listUiFiles();
  const hits: string[] = [];
  for (const file of files) {
    const { codeWithoutComments } = scanUiSource(fs.readFileSync(file, 'utf8'), path.extname(file));
    codeWithoutComments.split(/\r?\n/).forEach((line, idx) => {
      if (/\b(?:eyebrow|kicker)\b/i.test(line)) hits.push(`${rel(file)}:${idx + 1}: ${line.trim().slice(0, 120)}`);
    });
  }
  assert.deepEqual(hits, [], 'UI code must not define eyebrow or kicker labels/styles');
});
