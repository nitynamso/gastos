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

  const versionPath = path.join(DEST, 'js', 'lib', 'version.js');
  let versionFile = await readFile(versionPath, 'utf8');
  if (!/APP_VERSION = '[^']*';/.test(versionFile)) {
    throw new Error('No encontré APP_VERSION en js/lib/version.js');
  }
  versionFile = versionFile.replace(/APP_VERSION = '[^']*';/, `APP_VERSION = '${ver}';`);
  await writeFile(versionPath, versionFile, 'utf8');

  // Canal: personal (con Servicios) o público (sin Servicios).
  const buildPath = path.join(DEST, 'js', 'lib', 'build.js');
  let buildFile = await readFile(buildPath, 'utf8');

  const conServicios = process.env.CUANTO_SERVICES !== '0';
  const canal = conServicios ? 'personal' : 'publico';
  const updateUrl = process.env.CUANTO_UPDATE_URL
    || (conServicios ? 'https://update.cuanto.neoweb.lat/personal' : 'https://update.cuanto.neoweb.lat');

  buildFile = buildFile.replace(/services: (true|false)/, `services: ${conServicios}`);
  buildFile = buildFile.replace(/channel: '[^']*'/, `channel: '${canal}'`);
  buildFile = buildFile.replace(/updateUrl: '[^']*'/, `updateUrl: '${updateUrl}'`);

  await writeFile(buildPath, buildFile, 'utf8');
  console.log(`  canal: ${canal}${conServicios ? ' (con Servicios)' : ' (sin Servicios)'} · ${updateUrl}`);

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
