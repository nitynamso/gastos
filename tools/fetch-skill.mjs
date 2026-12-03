#!/usr/bin/env node
/* Descarga la skill mobile-android-design desde el repo de wshobson/agents
   y la deja en skills/mobile-android-design/ (versionada con el proyecto).

   Uso:  node tools/fetch-skill.mjs
*/

import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE = 'https://raw.githubusercontent.com/wshobson/agents/main/plugins/ui-design/skills/mobile-android-design';

const FILES = [
  'SKILL.md',
  'references/details.md',
  'references/material3-theming.md',
  'references/compose-components.md',
  'references/android-navigation.md'
];

async function download(rel) {
  const url = `${BASE}/${rel}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${res.status} al bajar ${rel}`);
  const text = await res.text();
  const dest = path.join(ROOT, 'skills', 'mobile-android-design', rel);
  await mkdir(path.dirname(dest), { recursive: true });
  await writeFile(dest, text, 'utf8');
  return { rel, bytes: Buffer.byteLength(text) };
}

const results = [];
for (const f of FILES) {
  try {
    results.push(await download(f));
  } catch (err) {
    console.error(`✗ ${f}: ${err.message}`);
    process.exitCode = 1;
  }
}

for (const r of results) {
  console.log(`✓ ${r.rel.padEnd(38)} ${(r.bytes / 1024).toFixed(1)} KB`);
}
console.log(`\n${results.length}/${FILES.length} archivos en skills/mobile-android-design/`);
