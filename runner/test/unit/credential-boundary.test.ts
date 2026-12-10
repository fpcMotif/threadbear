// Threadbear's credential boundary: repo code never reads OAuth tokens or
// Keychain credentials from Claude or Codex. Only the official CLIs use their
// own logins; the single exception is Threadbear's own year-long token file
// (threadbear-token.json), confined to the explicit allowlist below.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const REPO = path.resolve(import.meta.dirname, '..', '..', '..');
const SCAN_ROOTS = [
  'runner/src',
  'scripts',
  'desktop/core/src',
  'desktop/gpui/src',
  'desktop/client/src',
  'desktop/web/src',
];
const CODE_EXTS = new Set(['.ts', '.tsx', '.mts', '.cts', '.mjs', '.js', '.cjs', '.rs', '.py', '.sh', '.zsh', '.pl', '.swift']);
const SKIP_DIRS = new Set(['node_modules', '.build', 'target', '.git']);

function rel(file: string): string {
  return path.relative(REPO, file).split(path.sep).join('/');
}

function listCodeFiles(): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    if (!fs.existsSync(dir)) return;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (SKIP_DIRS.has(e.name)) continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full);
      else if (CODE_EXTS.has(path.extname(e.name)) && !/\.(?:test|spec)\.[a-z]+$/.test(e.name)) out.push(full);
    }
  };
  for (const root of SCAN_ROOTS) walk(path.join(REPO, root));
  return out.sort();
}

// Strips comments (preserving string literals so URLs like "https://..." stay
// intact) and drops Rust #[cfg(test)] modules.
function stripComments(source: string, ext: string): string {
  let text = source;
  if (ext === '.rs') {
    const idx = text.search(/^\s*#\[cfg\(test\)\]/m);
    if (idx >= 0) text = text.slice(0, idx);
  }
  const hashComments = ext === '.sh' || ext === '.zsh' || ext === '.py' || ext === '.pl';
  let out = '';
  let i = 0;
  const n = text.length;
  while (i < n) {
    const ch = text[i]!;
    const next = text[i + 1];
    // String literals: copy verbatim (do not treat // or # inside strings as comments).
    // In Rust, single quotes start lifetimes ('a) rather than multi-char strings; and
    // single/double-quoted strings never span unescaped newlines (guards against regex quotes).
    const isStringStart = ch === '"' || (ch === "'" && ext !== '.rs') || (!hashComments && ch === '`');
    if (isStringStart) {
      const quote = ch;
      out += ch;
      i++;
      while (i < n) {
        const c = text[i]!;
        out += c;
        if (c === '\\' && i + 1 < n) {
          out += text[i + 1]!;
          i += 2;
          continue;
        }
        i++;
        if (c === quote || (quote !== '`' && c === '\n')) break;
      }
      continue;
    }
    if (hashComments) {
      if (ch === '#') {
        while (i < n && text[i] !== '\n') i++;
        continue;
      }
    } else {
      if (ch === '/' && next === '/') {
        while (i < n && text[i] !== '\n') i++;
        continue;
      }
      if (ch === '/' && next === '*') {
        i += 2;
        while (i < n && !(text[i] === '*' && text[i + 1] === '/')) {
          if (text[i] === '\n') out += '\n';
          i++;
        }
        i += 2;
        continue;
      }
    }
    out += ch;
    i++;
  }
  return out;
}

function scanNonCommentCode(pattern: RegExp): string[] {
  const hits: string[] = [];
  for (const file of listCodeFiles()) {
    const code = stripComments(fs.readFileSync(file, 'utf8'), path.extname(file));
    if (pattern.test(code)) hits.push(rel(file));
  }
  return hits.sort();
}

function assertAllowlistExists(allowlist: Record<string, string>): void {
  const missing = Object.keys(allowlist).filter((f) => !fs.existsSync(path.join(REPO, f)));
  assert.deepEqual(missing, [], 'remove stale entries from the credential-boundary allowlist');
}

const KEYCHAIN_ALLOWED: Record<string, string> = {
  'runner/src/withhold.ts': 'blocklist regex withholding agent commands that inspect macOS Keychain (never executes security)',
};

const AUTH_JSON_ALLOWED: Record<string, string> = {
  'runner/src/accounts.ts': 'existence check only (existsChecked), never opens or reads auth.json bytes',
  'runner/src/adapters/acp/agents.ts': 'existence check only (fs.existsSync on ~/.grok/auth.json), never reads bytes',
  'runner/src/sign-in-state.ts': 'mtime stat only (statMtime), never opens or reads auth.json bytes',
};

const YEAR_TOKEN_LITERAL_ALLOWED: Record<string, string> = {
  'desktop/core/src/sign_in.rs': 'defines TOKEN_FILE path passed to claude_token.py during user-driven claude setup-token',
  'runner/src/withhold.ts': 'blocklist regex keeping threadbear-token.json out of uploaded tool output',
  'runner/src/year-token.ts': 'canonical reader/writer of threadbear-token.json',
};

const READ_YEAR_TOKEN_ALLOWED: Record<string, string> = {
  'runner/src/accounts.ts': 'reads year-token expiry metadata for account status display',
  'runner/src/adapters/claude/adapter.ts': "passes a login's own year-long token to that login's Claude CLI",
  'runner/src/login-share.ts': "seals a login's year-long token to another runner's public key when login sharing is enabled",
  'runner/src/virtual-runners.ts': 'sends a chosen login token to cloudTokens.useMac on a cloud token card',
  'runner/src/year-token.ts': 'defines readYearToken',
};

const OAUTH_ENV_ALLOWED: Record<string, string> = {
  'runner/src/adapters/claude/adapter.ts': "passes a login's own year-long token to that login's Claude CLI and clears inherited values",
  'runner/src/virtual-runners.ts': 'deletes CLAUDE_CODE_OAUTH_TOKEN from child environment',
  'runner/src/year-token-maker.ts': 'deletes CLAUDE_CODE_OAUTH_TOKEN from child environment before claude setup-token',
};

test('no production code reads macOS Keychain credentials', () => {
  assertAllowlistExists(KEYCHAIN_ALLOWED);
  const hits = scanNonCommentCode(/\b(?:security\s+(?:-\S+\s+)*)?(?:find-generic-password|find-internet-password|dump-keychain)\b|\bSecItemCopyMatching\b/);
  assert.deepEqual(
    hits.filter((f) => !(f in KEYCHAIN_ALLOWED)),
    [],
    'never read Keychain credentials from repo code; spawn official CLIs under the user login instead',
  );
  const withhold = stripComments(fs.readFileSync(path.join(REPO, 'runner/src/withhold.ts'), 'utf8'), '.ts');
  assert.doesNotMatch(withhold, /\b(?:execFile|execFileSync|spawn|spawnSync|exec|execSync)\b/, 'withhold.ts must only match patterns, never execute commands');
});

test('no production code references Claude OAuth .credentials.json', () => {
  const hits = scanNonCommentCode(/\.credentials\.json/);
  assert.deepEqual(hits, [], 'never read or copy Claude OAuth .credentials.json');
});

test('auth.json is only stat/exists-checked in allowlisted modules and never read', () => {
  assertAllowlistExists(AUTH_JSON_ALLOWED);
  const hits = scanNonCommentCode(/['"`][^'"`\n]*auth\.json['"`]/);
  assert.deepEqual(
    hits.filter((f) => !(f in AUTH_JSON_ALLOWED)),
    [],
    'never read Codex/CLI auth.json; only allowlisted existence/mtime checks are permitted',
  );
  // Ensure none of the allowlisted files actually read bytes from auth.json.
  for (const f of Object.keys(AUTH_JSON_ALLOWED)) {
    const code = stripComments(fs.readFileSync(path.join(REPO, f), 'utf8'), path.extname(f));
    assert.doesNotMatch(
      code,
      /(?:readFile|readFileSync|open|openSync|createReadStream)\([^)]*auth\.json/,
      `${f} must never open or read auth.json bytes`,
    );
  }
});

test('threadbear-token.json and readYearToken stay confined to the minimal allowlist', () => {
  assertAllowlistExists(YEAR_TOKEN_LITERAL_ALLOWED);
  assertAllowlistExists(READ_YEAR_TOKEN_ALLOWED);
  const literalHits = scanNonCommentCode(/threadbear-token\.json/);
  assert.deepEqual(
    literalHits.filter((f) => !(f in YEAR_TOKEN_LITERAL_ALLOWED)),
    [],
    'keep threadbear-token.json confined to year-token.ts, sign_in.rs, and withhold.ts',
  );
  const readerHits = scanNonCommentCode(/\breadYearToken\b/);
  assert.deepEqual(
    readerHits.filter((f) => !(f in READ_YEAR_TOKEN_ALLOWED)),
    [],
    'only allowlisted modules may call readYearToken',
  );
});

test('CLAUDE_CODE_OAUTH_TOKEN stays confined to the minimal allowlist', () => {
  assertAllowlistExists(OAUTH_ENV_ALLOWED);
  const hits = scanNonCommentCode(/\bCLAUDE_CODE_OAUTH_TOKEN\b/);
  assert.deepEqual(
    hits.filter((f) => !(f in OAUTH_ENV_ALLOWED)),
    [],
    'only adapters/claude/adapter.ts may set CLAUDE_CODE_OAUTH_TOKEN (and cleanup modules may delete it)',
  );
  // Modules allowed only to delete CLAUDE_CODE_OAUTH_TOKEN must never assign or read it.
  for (const f of ['runner/src/virtual-runners.ts', 'runner/src/year-token-maker.ts']) {
    const code = stripComments(fs.readFileSync(path.join(REPO, f), 'utf8'), '.ts');
    assert.doesNotMatch(code, /CLAUDE_CODE_OAUTH_TOKEN\s*=/, `${f} may only delete CLAUDE_CODE_OAUTH_TOKEN, never assign it`);
    assert.doesNotMatch(code, /process\.env\.CLAUDE_CODE_OAUTH_TOKEN/, `${f} must not read process.env.CLAUDE_CODE_OAUTH_TOKEN`);
  }
});
