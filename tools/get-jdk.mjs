#!/usr/bin/env node
/* Descarga un JDK 21 (Temurin) dentro de .tools/jdk-21.

   ¿Por qué? El JBR que trae Android Studio hoy es Java 25, y Gradle 8.14.2
   —el que exige cordova-android 15— solo soporta hasta Java 24. Sin un JDK
   compatible el build muere con "Unsupported class file major version 69".

   Uso:  node tools/get-jdk.mjs
*/

import { createWriteStream } from 'node:fs';
import { mkdir, rm, stat, readdir, rename } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const URL = 'https://api.adoptium.net/v3/binary/latest/21/ga/windows/x64/jdk/hotspot/normal/eclipse';
const ZIP = path.join(ROOT, '.tools', 'jdk-21.zip');
const DEST = path.join(ROOT, '.tools', 'jdk-21');

async function yaEsta() {
  try {
    const s = await stat(path.join(DEST, 'bin', 'javac.exe'));
    return s.isFile();
  } catch {
    return false;
  }
}

async function main() {
  if (await yaEsta()) {
    console.log(`Ya está en ${DEST}`);
    return;
  }

  await mkdir(path.join(ROOT, '.tools'), { recursive: true });

  console.log('Bajando JDK 21 (Temurin)…');
  const res = await fetch(URL, { redirect: 'follow' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  if (!res.body) throw new Error('respuesta sin cuerpo');

  const total = Number(res.headers.get('content-length') || 0);
  let visto = 0;
  let ultimo = 0;

  const lector = Readable.fromWeb(res.body);
  lector.on('data', (c) => {
    visto += c.length;
    const pct = total ? Math.round((visto / total) * 100) : 0;
    if (pct >= ultimo + 20) {
      ultimo = pct;
      console.log(`  ${pct}% · ${(visto / 1048576).toFixed(0)} MB`);
    }
  });

  await pipeline(lector, createWriteStream(ZIP));
  const size = (await stat(ZIP)).size;
  console.log(`  descargado: ${(size / 1048576).toFixed(0)} MB`);
  console.log('  descomprimiendo… (el zip lo expande PowerShell)');
  console.log(ZIP);
}

main().catch(async (err) => {
  console.error('✗', err.message);
  await rm(ZIP, { force: true }).catch(() => {});
  process.exit(1);
});

export { DEST, ZIP };
