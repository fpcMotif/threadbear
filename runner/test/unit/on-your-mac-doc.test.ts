// docs/on-your-mac.md is the public security disclosure that strangers' agents
// check the codebase against (site/scripts/build.mjs, INSTALL_PROMPT). Every
// real external https:// or wss:// hostname embedded in production source
// under runner/src/, convex/, relay/convex/ and desktop/{core,gpui,web}/src/
// must appear in docs/on-your-mac.md so new outbound services cannot ship
// undisclosed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const REPO = path.resolve(import.meta.dirname, '..', '..', '..');
const DOC_PATH = path.join(REPO, 'docs', 'on-your-mac.md');

const SCAN_ROOTS: readonly { dir: string; exts: readonly string[] }[] = [
  { dir: 'runner/src', exts: ['.ts', '.js', '.mjs', '.py', '.sh'] },
  { dir: 'convex', exts: ['.ts'] },
  { dir: 'relay/convex', exts: ['.ts'] },
  { dir: 'desktop/core/src', exts: ['.rs'] },
  { dir: 'desktop/gpui/src', exts: ['.rs'] },
  { dir: 'desktop/web/src', exts: ['.rs'] },
];

// Hostnames that appear inside URL literals in production source without
// representing an external network endpoint the app or backend contacts.
const NON_OUTBOUND_HOSTS = new Set([
  // Local loopback.
  'localhost',
  '127.0.0.1',
  // Synthetic OS default-browser probe (open_gate.rs queries NSWorkspace
  // without sending a network request) and RFC 2606 example host.
  'example.com',
  // Synthetic RFC 2606 .invalid CSP origin for sealed local pictures.
  'pictures.threadbear.invalid',
  // SVG/XML namespace URI (`xmlns="http://www.w3.org/2000/svg"`).
  'www.w3.org',
  // Agent Plugins JSON `$schema` identifier URIs (never fetched).
  'agent-plugins.org',
  // OAuth2 scope URI inside JWT claims (`https://www.googleapis.com/auth/firebase.messaging`).
  'www.googleapis.com',
  // URL prefix parser alias (`https://www.github.com/` alongside disclosed `github.com`).
  'www.github.com',
  // Plain-text Windows install hint in an error string (`runner/src/system-tools.ts`).
  'git-scm.com',
  // Sample/demo thread prose (`runner/src/samples.ts`).
  'playwright.dev',
]);

const SKIP_DIRS = new Set(['node_modules', '_generated', 'target', 'experiments', 'recipes']);
const URL_HOST_RE = /(?:https?|wss?):\/\/(?:[a-zA-Z0-9._-]+@)?([a-zA-Z0-9.-]+\.[a-zA-Z]{2,}|localhost|127\.0\.0\.1)(?::\d+)?/g;

function walkSourceFiles(dir: string, exts: readonly string[]): string[] {
  const out: string[] = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const at = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkSourceFiles(at, exts));
      continue;
    }
    if (!exts.some((ext) => entry.name.endsWith(ext))) continue;
    if (/\.test\.tsx?$|_tests?\.rs$|^tests\.rs$/.test(entry.name)) continue;
    out.push(at);
  }
  return out;
}

function extractOutboundHosts(): Map<string, string[]> {
  const found = new Map<string, string[]>();
  for (const { dir, exts } of SCAN_ROOTS) {
    for (const file of walkSourceFiles(path.join(REPO, dir), exts)) {
      let lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
      if (file.endsWith('.rs')) {
        const testStart = lines.findIndex((line) => /^\s*#\[cfg\(test\)\]/.test(line));
        if (testStart >= 0) lines = lines.slice(0, testStart);
      }
      const rel = path.relative(REPO, file);
      lines.forEach((raw, idx) => {
        const trimmed = raw.trim();
        if (trimmed.startsWith('//') || trimmed.startsWith('/*') || trimmed.startsWith('* ') || trimmed === '*') return;
        if ((file.endsWith('.sh') || file.endsWith('.py')) && trimmed.startsWith('#')) return;
        const code = raw.replace(/(?<!:)\/\/.*$/, '');
        for (const m of code.matchAll(URL_HOST_RE)) {
          const host = m[1].toLowerCase();
          if (NON_OUTBOUND_HOSTS.has(host) || host.endsWith('.invalid')) continue;
          const refs = found.get(host) ?? [];
          refs.push(`${rel}:${idx + 1}`);
          found.set(host, refs);
        }
      });
    }
  }
  return found;
}

test('every non-test outbound host in runner, backend, relay and desktop source is disclosed in docs/on-your-mac.md', () => {
  const doc = fs.readFileSync(DOC_PATH, 'utf8').toLowerCase();
  const hosts = extractOutboundHosts();
  // Sanity-check that the scanner sees key hosts across all scanned areas.
  for (const expected of [
    'api.github.com',
    'api.push.apple.com',
    'api.sandbox.push.apple.com',
    'fcm.googleapis.com',
    'o4508736647266304.ingest.us.sentry.io',
    'cef-builds.spotifycdn.com',
  ]) {
    assert.ok(hosts.has(expected), `expected scanner to find ${expected}`);
  }

  const undisclosed: string[] = [];
  for (const [host, refs] of [...hosts.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    if (!doc.includes(host)) {
      undisclosed.push(`${host} (${refs.slice(0, 3).join(', ')})`);
    }
  }
  assert.deepEqual(
    undisclosed,
    [],
    `disclose these outbound hosts in docs/on-your-mac.md (or document why they are non-network URIs): ${undisclosed.join('; ')}`,
  );
});
