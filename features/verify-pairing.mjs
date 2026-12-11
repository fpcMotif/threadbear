// Fails when a .feature file has no step file of its own, or a scenario's
// tag doesn't name a real entry in features/manifest.json. As in Let's
// Build It: steps/<name>.steps.ts owns <name>.feature, and files starting
// with _ don't own one.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const features = fs.readdirSync(here).filter((f) => f.endsWith('.feature'));
const steps = fs.readdirSync(path.join(here, 'steps')).filter((f) => f.endsWith('.steps.ts') && !f.startsWith('_'));
const errors = [];

for (const s of steps) {
  const name = s.replace(/\.steps\.ts$/, '');
  if (!features.includes(`${name}.feature`)) errors.push(`steps/${s} has no ${name}.feature`);
}
for (const f of features) {
  if (!steps.includes(f.replace(/\.feature$/, '.steps.ts'))) errors.push(`${f} has no step file (steps/${f.replace(/\.feature$/, '.steps.ts')})`);
}

// Every scenario says which features/manifest.json entry it covers, so the
// parity table can be worked out from what passes.
const manifest = JSON.parse(fs.readFileSync(path.join(here, 'manifest.json'), 'utf8'));
const ids = new Set();
const notIds = new Set();
for (const tag of manifest.metaTags ?? []) {
  if (notIds.has(tag)) errors.push(`features/manifest.json lists metaTag "${tag}" more than once`);
  notIds.add(tag);
}
for (const area of manifest.areas ?? []) {
  for (const feature of area.features ?? []) {
    if (!feature.id || !/^[a-z0-9.\-_]+$/.test(feature.id)) {
      errors.push(`features/manifest.json has invalid feature id "${feature.id ?? ''}" in "${area.area ?? ''}"`);
      continue;
    }
    if (ids.has(feature.id)) errors.push(`features/manifest.json lists duplicate feature id "${feature.id}"`);
    if (notIds.has(feature.id)) errors.push(`features/manifest.json id "${feature.id}" collides with metaTags`);
    ids.add(feature.id);
  }
}

for (const f of features) {
  const lines = fs.readFileSync(path.join(here, f), 'utf8').split('\n');
  lines.forEach((line, i) => {
    if (/^\s*Scenario( Outline)?:/.test(line)) {
      const tags = (lines[i - 1] ?? '').trim().startsWith('@') ? lines[i - 1].trim().split(/\s+/) : [];
      const named = tags.map((t) => t.slice(1)).filter((t) => !notIds.has(t));
      if (!named.length) errors.push(`${f}:${i + 1} has no features/manifest.json id tag`);
      for (const t of named) if (!ids.has(t)) errors.push(`${f}:${i} tags @${t}, which isn't in features/manifest.json`);
    }
  });
}

if (errors.length) {
  console.error(`Feature files don't line up:\n\n${errors.join('\n')}`);
  process.exit(1);
}
console.log(`${features.length} feature files, each with its steps, and every scenario names a features/manifest.json entry.`);
