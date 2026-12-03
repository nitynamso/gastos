#!/usr/bin/env node
/* Verifica que cada `import { a, b } from './x.js'` exista realmente como
   export en el archivo destino.

   Un import inexistente no da error de sintaxis: el navegador aborta el
   módulo entero y la app no arranca (se queda en el logo). Este chequeo lo
   detecta antes de abrir el navegador.

   Uso:  node tools/check-imports.mjs
*/

import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

async function walk(dir, out = []) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) await walk(full, out);
    else if (entry.name.endsWith('.js') || entry.name.endsWith('.mjs')) out.push(full);
  }
  return out;
}

/** Nombres exportados por un archivo (incluye `export { a as b }` y `export *`). */
function exportsOf(src) {
  const names = new Set();
  let starFrom = null;

  for (const m of src.matchAll(/export\s+(?:async\s+)?(?:function|class|const|let|var)\s+([A-Za-z_$][\w$]*)/g)) {
    names.add(m[1]);
  }
  for (const m of src.matchAll(/export\s*\{([^}]*)\}/g)) {
    for (const part of m[1].split(',')) {
      const t = part.trim();
      if (!t) continue;
      const as = t.split(/\s+as\s+/);
      names.add((as[1] || as[0]).trim());
    }
  }
  const star = src.match(/export\s+\*\s+from\s+['"]([^'"]+)['"]/);
  if (star) starFrom = star[1];
  if (/export\s+default\b/.test(src)) names.add('default');

  return { names, starFrom };
}

/** Importa los nombres que pide un archivo: [{ from, spec, names, line }] */
function importsOf(src) {
  const out = [];
  // No se ancla al inicio de línea: dos imports en la misma línea también
  // cuentan (ese fue exactamente el caso que se escapó).
  const re = /import\s+([^'"]*?)\s*from\s*['"]([^'"]+)['"]/g;

  for (const m of src.matchAll(re)) {
    const clause = m[1].trim();
    const from = m[2];
    const names = [];
    const braces = clause.match(/\{([^}]*)\}/);
    if (braces) {
      for (const part of braces[1].split(',')) {
        const t = part.trim();
        if (!t) continue;
        names.push(t.split(/\s+as\s+/)[0].trim());
      }
    }
    const line = src.slice(0, m.index).split('\n').length;
    out.push({ from, names, line });
  }

  return out;
}

const files = await walk(path.join(ROOT, 'js'))
  .then((f) => f.concat([path.join(ROOT, 'functions/api/rates.js'), path.join(ROOT, 'functions/api/_core.js')]));

let problems = 0;
let checked = 0;

for (const file of files) {
  const src = await readFile(file, 'utf8');
  const rel = path.relative(ROOT, file);

  for (const imp of importsOf(src)) {
    if (!imp.from.startsWith('.')) continue;
    const target = path.resolve(path.dirname(file), imp.from);

    let targetSrc;
    try {
      targetSrc = await readFile(target, 'utf8');
    } catch {
      console.error(`✗ ${rel}:${imp.line}  importa de un archivo que no existe: ${imp.from}`);
      problems++;
      continue;
    }

    const { names, starFrom } = exportsOf(targetSrc);
    const targetRel = path.relative(ROOT, target);

    if (starFrom) {
      const starTarget = await readFile(path.resolve(path.dirname(target), starFrom), 'utf8').catch(() => '');
      for (const n of exportsOf(starTarget).names) names.add(n);
    }

    for (const name of imp.names) {
      checked++;
      if (!names.has(name)) {
        console.error(`✗ ${rel}:${imp.line}  «${name}» no se exporta en ${targetRel}`);
        problems++;
      }
    }
  }
}

console.log(`\n${checked} importaciones con nombre revisadas en ${files.length} archivos`);
if (problems) {
  console.error(`✗ ${problems} problema(s) — la app no arrancaría en el navegador.\n`);
  process.exit(1);
}
console.log('✓ todos los imports resuelven\n');
