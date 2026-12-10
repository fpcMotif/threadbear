// Works out the parity table from what actually passed.
//
//   node parity.mjs [reports folder] [--out <path>]
//
// Each machine's run leaves reports/gpui-<os>.json. This reads those, the tags
// in the .feature files and features/manifest.json, and writes the Markdown
// table to stdout (or --out <path>, updating between <!-- parity:start/end -->
// markers if the target file already has them).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
let reportsArg;
let outArg;
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === '--out') {
    outArg = argv[++i];
    if (!outArg) throw new Error('--out requires a path');
  } else if (argv[i].startsWith('--out=')) {
    outArg = argv[i].slice('--out='.length);
  } else if (!reportsArg) {
    reportsArg = argv[i];
  }
}
const reports = path.resolve(reportsArg ?? path.join(here, 'reports'));
// The GPUI app on each system (the Swift app's column went with it, 2 Dec 2026).
const columns = [
  { key: 'gpui-mac', title: 'Mac', os: 'mac' },
  { key: 'gpui-windows', title: 'Windows', os: 'windows' },
  { key: 'gpui-linux', title: 'Linux', os: 'linux' },
];

// The rows, in manifest.json's order, under their area headings.
const manifest = JSON.parse(fs.readFileSync(path.join(here, 'manifest.json'), 'utf8'));
const rows = [];
for (const area of manifest.areas ?? []) {
  for (const feature of area.features ?? []) {
    rows.push({ id: feature.id, name: feature.name, heading: area.area });
  }
}

// Every scenario and its tags, from the files rather than a run, so one that
// no machine has run yet still counts as there.
const scenarios = [];
for (const f of fs.readdirSync(here).filter((n) => n.endsWith('.feature')).sort()) {
  const lines = fs.readFileSync(path.join(here, f), 'utf8').split('\n');
  lines.forEach((line, i) => {
    const m = /^\s*Scenario(?: Outline)?: (.+)/.exec(line);
    if (!m) return;
    const tags = (lines[i - 1] ?? '').trim().startsWith('@') ? lines[i - 1].trim().split(/\s+/).map((t) => t.slice(1)) : [];
    scenarios.push({ feature: f, name: m[1].trim(), tags });
  });
}

function results(key) {
  // A run split into shards (TB_SHARD in cucumber.mjs) leaves one report each.
  const files = fs.existsSync(reports)
    ? fs.readdirSync(reports).filter((n) => n === `${key}.json` || (n.startsWith(`${key}.shard-`) && n.endsWith('.json')))
    : [];
  if (!files.length) return undefined;
  const out = new Map();
  for (const feature of files.flatMap((n) => JSON.parse(fs.readFileSync(path.join(reports, n), 'utf8')))) {
    for (const el of feature.elements ?? []) {
      if (el.type !== 'scenario') continue;
      const passed = el.steps.every((s) => s.result?.status === 'passed' || s.result?.status === 'skipped');
      const anyRun = el.steps.some((s) => s.result?.status === 'passed' && !s.hidden);
      out.set(`${path.basename(feature.uri)}: ${el.name}`, passed && anyRun);
    }
  }
  return out;
}

const runs = Object.fromEntries(columns.map((c) => [c.key, results(c.key)]));

function cell(column, row) {
  const covering = scenarios.filter((s) => s.tags.includes(row.id));
  if (!covering.length) return '';
  const run = runs[column.key];
  let seen = false;
  let pending = false;
  for (const s of covering) {
    // @gpui-pending: not done anywhere; @linux-pending and the like: not on that system.
    if (s.tags.includes('gpui-pending') || s.tags.includes(`${column.os}-pending`) || s.tags.includes('manual')) {
      pending = true;
      continue;
    }
    const got = run?.get(`${s.feature}: ${s.name}`);
    if (got === false) return 'FAIL';
    if (got === true) seen = true;
    else pending = true;
  }
  if (pending) return seen ? 'partly' : 'pending';
  return seen ? 'pass' : '';
}

const specced = rows.filter((r) => scenarios.some((s) => s.tags.includes(r.id)));
const lines = [];
lines.push(`${specced.length} of ${rows.length} features have a spec so far, across ${scenarios.length} scenarios.`);
lines.push('');
const counts = columns.map((c) => {
  const run = runs[c.key];
  if (!run) return `${c.title}: not run`;
  const passed = [...run.values()].filter(Boolean).length;
  return `${c.title}: ${passed} of ${scenarios.length}`;
});
lines.push(`Scenarios passing: ${counts.join(', ')}.`);
lines.push('');
let last = '';
for (const row of specced) {
  if (row.heading !== last) {
    last = row.heading;
    lines.push('', `### ${row.heading}`, '', `| Feature | ${columns.map((c) => c.title).join(' | ')} |`, `|---|${columns.map(() => '---').join('|')}|`);
  }
  lines.push(`| \`${row.id}\` ${row.name} | ${columns.map((c) => cell(c, row)).join(' | ')} |`);
}

const body = lines.join('\n');
if (outArg && outArg !== '-') {
  const out = path.resolve(outArg);
  const start = '<!-- parity:start -->';
  const end = '<!-- parity:end -->';
  if (fs.existsSync(out)) {
    const text = fs.readFileSync(out, 'utf8');
    const a = text.indexOf(start);
    const b = text.indexOf(end);
    if (a >= 0 && b >= 0) {
      fs.writeFileSync(out, `${text.slice(0, a + start.length)}\n\n${body}\n\n${text.slice(b)}`);
    } else {
      fs.writeFileSync(out, `${body}\n`);
    }
  } else {
    fs.writeFileSync(out, `${body}\n`);
  }
  console.log(`${path.basename(out)}: ${specced.length} features, ${counts.join(', ')}`);
} else {
  process.stdout.write(`${body}\n`);
}
