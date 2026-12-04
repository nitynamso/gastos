#!/usr/bin/env node
/* Captura de pantalla para revisar la app sin abrirla a mano.
 *
 * Levanta Microsoft Edge en modo headless por CDP y guarda un PNG con el tamaño
 * exacto de un teléfono. Sirve para verificar cambios visuales de verdad.
 *
 * Uso:
 *   node tools/shot.mjs <url> <salida.png> [esperaMs] [ancho] [alto]
 *
 * Ejemplos:
 *   node tools/shot.mjs http://localhost:5173/ .tools/hoy.png
 *   node tools/shot.mjs "http://localhost:5173/?click=%5Bdata-tab%3D%22settings%22%5D" .tools/ajustes.png
 *
 * Si la URL trae ?click=<selector>, toca ese elemento antes de capturar.
 * La página puede dejar datos en `window.__probe` y se imprimen en consola.
 *
 * Requiere Edge instalado (se puede cambiar con la variable EDGE_PATH).
 */

import { spawn } from 'node:child_process';
import { writeFileSync, rmSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const [url, outFile, waitMs = '6000', w = '430', h = '932'] = process.argv.slice(2);
if (!url || !outFile) {
  console.error('Uso: node tools/shot.mjs <url> <salida.png> [esperaMs] [ancho] [alto]');
  process.exit(1);
}

const EDGE = process.env.EDGE_PATH
  || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';

const PORT = 9300 + Math.floor(Math.random() * 400);
const profile = path.join(ROOT, '.tools', `cdp-${Date.now()}`);
mkdirSync(path.dirname(path.resolve(ROOT, outFile)), { recursive: true });

const child = spawn(EDGE, [
  '--headless=new', '--no-sandbox', '--disable-gpu', '--hide-scrollbars',
  '--no-first-run', '--disable-extensions', '--mute-audio',
  `--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`, 'about:blank'
], { stdio: 'ignore' });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function endpoint() {
  for (let i = 0; i < 80; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
      const page = list.find((t) => t.type === 'page');
      if (page?.webSocketDebuggerUrl) return page.webSocketDebuggerUrl;
    } catch { /* todavía no */ }
    await sleep(150);
  }
  throw new Error('CDP no respondió');
}

function rpc(ws) {
  let id = 0;
  const pending = new Map();

  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(ev.data);
    if (!msg.id || !pending.has(msg.id)) return;
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result);
  });

  return (method, params = {}) => new Promise((resolve, reject) => {
    const msgId = ++id;
    pending.set(msgId, { resolve, reject });
    ws.send(JSON.stringify({ id: msgId, method, params }));
    setTimeout(() => {
      if (pending.has(msgId)) { pending.delete(msgId); reject(new Error(`timeout ${method}`)); }
    }, 30000);
  });
}

try {
  const ws = new WebSocket(await endpoint());
  await new Promise((res, rej) => {
    ws.addEventListener('open', res, { once: true });
    ws.addEventListener('error', rej, { once: true });
  });

  const send = rpc(ws);
  await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', {
    width: Number(w), height: Number(h), deviceScaleFactor: 1, mobile: Number(w) <= 600
  });

  await send('Page.navigate', { url });
  await sleep(Number(waitMs));

  const clickTarget = new URL(url).searchParams.get('click');
  if (clickTarget) {
    await send('Runtime.evaluate', {
      expression: `document.querySelector(${JSON.stringify(clickTarget)})?.click()`,
      returnByValue: true
    });
    await sleep(1200);
  }

  // ?scroll=9999 baja hasta el final antes de capturar.
  const scrollTo = new URL(url).searchParams.get('scroll');
  if (scrollTo) {
    await send('Runtime.evaluate', {
      expression: `window.scrollTo(0, ${Number(scrollTo) || 0})`,
      returnByValue: true
    });
    await sleep(600);
  }

  const probe = await send('Runtime.evaluate', {
    expression: 'JSON.stringify(window.__probe || null)',
    returnByValue: true
  });
  if (probe?.result?.value && probe.result.value !== 'null') console.log('probe:', probe.result.value);

  const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  const target = path.resolve(ROOT, outFile);
  writeFileSync(target, Buffer.from(shot.data, 'base64'));
  console.log(`ok ${outFile}`);
  ws.close();
} catch (err) {
  console.error('fallo:', err.message);
  process.exitCode = 1;
} finally {
  try { child.kill('SIGKILL'); } catch { /* noop */ }
  await sleep(300);
  try { rmSync(profile, { recursive: true, force: true }); } catch { /* noop */ }
}
