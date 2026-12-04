#!/usr/bin/env node
/* Copia la app web a native/www y le inyecta cordova.js.
   Cordova empaqueta lo que haya en www/, así que este script es el "build".

   Uso:  node tools/build-www.mjs
*/

import { readFile, writeFile, mkdir, rm, cp } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = ROOT;
const DEST = path.join(ROOT, 'native', 'www');

const FILES = ['index.html', 'app.css', 'manifest.webmanifest'];
const DIRS = ['js', 'icons'];

async function main() {
  await rm(DEST, { recursive: true, force: true });
  await mkdir(DEST, { recursive: true });

  for (const f of FILES) {
    await cp(path.join(SRC, f), path.join(DEST, f));
  }
  for (const d of DIRS) {
    await cp(path.join(SRC, d), path.join(DEST, d), { recursive: true });
  }

  // El WebView necesita cordova.js antes de los módulos, o no hay puente
  // para la cámara, la barra de estado ni el botón atrás.
  const indexPath = path.join(DEST, 'index.html');
  let html = await readFile(indexPath, 'utf8');
  const anchor = '<script type="module" src="js/main.js"></script>';
  if (!html.includes(anchor)) throw new Error('No encontré el script de main.js en index.html');

  html = html.replace(anchor, `<script src="cordova.js"></script>\n${anchor}`);

  // Sin service worker: en nativo los archivos ya están empaquetados.
  html = html.replace(/\s*<link rel="manifest"[^>]*>/, '');

  await writeFile(indexPath, html, 'utf8');

  // La app nativa tiene que mostrar su versión de verdad: es lo que el día de
  // mañana compara el actualizador por internet contra version.json.
  const cfg = await readFile(path.join(ROOT, 'native', 'config.xml'), 'utf8');
  const ver = (cfg.match(/<widget[\s\S]*?\sversion="(\d+\.\d+\.\d+)"/) || [])[1];
  if (!ver) throw new Error('No pude leer la versión de native/config.xml');

  const settingsPath = path.join(DEST, 'js', 'screens', 'settings.js');
  let settings = await readFile(settingsPath, 'utf8');
  if (!/const APP_VERSION = '[^']*';/.test(settings)) {
    throw new Error('No encontré APP_VERSION en js/screens/settings.js');
  }
  settings = settings.replace(/const APP_VERSION = '[^']*';/, `const APP_VERSION = '${ver}';`);
  await writeFile(settingsPath, settings, 'utf8');

  const bytes = await du(DEST);
  console.log(`native/www listo · ${(bytes / 1024).toFixed(0)} KB · v${ver}`);
  console.log('  (cordova.js inyectado, manifest quitado, versión inyectada)');
}

async function du(dir) {
  const { readdir, stat } = await import('node:fs/promises');
  let total = 0;
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) total += await du(p);
    else total += (await stat(p)).size;
  }
  return total;
}

main().catch((err) => {
  console.error('✗', err.message);
  process.exit(1);
});
