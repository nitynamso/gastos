#!/usr/bin/env node
/* Descarga Gradle 8.14.2 (la versión que pide cordova-android 15) dentro de
   .tools/, para no depender de que esté instalado en el sistema.

   Uso:  node tools/get-gradle.mjs
*/

import { createWriteStream } from 'node:fs';
import { mkdir, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VERSION = '8.14.2';
const URL = `https://services.gradle.org/distributions/gradle-${VERSION}-bin.zip`;
const DEST = path.join(ROOT, '.tools', `gradle-${VERSION}-bin.zip`);

async function main() {
  await mkdir(path.dirname(DEST), { recursive: true });

  try {
    const info = await stat(DEST);
    if (info.size > 50_000_000) {
      console.log(`Ya está descargado (${(info.size / 1048576).toFixed(0)} MB)`);
      return;
    }
  } catch { /* no existe todavía */ }

  console.log(`Bajando Gradle ${VERSION}…`);
  const res = await fetch(URL, { redirect: 'follow' });
  if (!res.ok) throw new Error(`HTTP ${res.status} al bajar Gradle`);
  if (!res.body) throw new Error('respuesta sin cuerpo');

  const total = Number(res.headers.get('content-length') || 0);
  let visto = 0;
  let ultimo = 0;

  const lector = Readable.fromWeb(res.body);
  lector.on('data', (chunk) => {
    visto += chunk.length;
    const pct = total ? Math.round((visto / total) * 100) : 0;
    if (pct >= ultimo + 20) {
      ultimo = pct;
      console.log(`  ${pct}% · ${(visto / 1048576).toFixed(0)} MB`);
    }
  });

  await pipeline(lector, createWriteStream(DEST));
  const size = (await stat(DEST)).size;
  console.log(`Listo: ${DEST} (${(size / 1048576).toFixed(0)} MB)`);
}

main().catch(async (err) => {
  console.error('✗', err.message);
  await rm(DEST, { force: true }).catch(() => {});
  process.exit(1);
});
