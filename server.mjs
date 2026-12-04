#!/usr/bin/env node
/* Servidor local de desarrollo y uso offline en la computadora.
   Sirve la app estática y expone /api/rates con la misma lógica que la
   Pages Function, pero con caché en memoria (sin Cache API).

   Uso:  node server.mjs [--port 5173]
*/

import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { collectRates } from './functions/api/_core.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = __dirname;

const argPort = process.argv.indexOf('--port');
const PORT = Number(process.env.PORT || (argPort > -1 ? process.argv[argPort + 1] : 5173)) || 5173;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2'
};

const cache = new Map(); // date -> { payload, ts }
const CACHE_MS = 15 * 60 * 1000;

function todayInCaracas() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Caracas', year: 'numeric', month: '2-digit', day: '2-digit'
  }).format(new Date());
}

function sendJson(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'access-control-allow-origin': '*',
    'cache-control': 'no-store',
    'x-cuanto-server': '1'
  });
  res.end(data);
}

async function handleRates(req, res, url) {
  const date = url.searchParams.get('date') || todayInCaracas();
  const debug = url.searchParams.get('debug') === '1';
  const today = todayInCaracas();

  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > today) {
    return sendJson(res, 400, { error: 'fecha inválida' });
  }

  const hit = cache.get(date);
  const fresh = hit && Date.now() - hit.ts < CACHE_MS;

  if (hit && fresh && !debug) return sendJson(res, 200, { ...hit.payload, cached: true });

  try {
    const payload = await collectRates({ date, previous: hit?.payload || null, debug });
    if (!payload.degraded) cache.set(date, { payload, ts: Date.now() });
    console.log(`[rates] ${date} · BCV ${payload.bcv.rate || '—'} · Paralelo ${payload.binance.rate || '—'}${payload.degraded ? ' (degradado)' : ''}`);
    return sendJson(res, 200, payload);
  } catch (err) {
    if (hit) return sendJson(res, 200, { ...hit.payload, stale: true, error: String(err?.message || err) });
    return sendJson(res, 503, { error: 'sin datos de tasa', detail: String(err?.message || err) });
  }
}

async function serveStatic(req, res, url) {
  let pathname = decodeURIComponent(url.pathname);
  if (pathname === '/') pathname = '/index.html';

  const filePath = path.join(ROOT, pathname);
  // Nunca salir del directorio del proyecto.
  if (!filePath.startsWith(ROOT)) {
    res.writeHead(403).end('Prohibido');
    return;
  }

  try {
    const info = await stat(filePath);
    if (info.isDirectory()) throw new Error('dir');
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      'content-type': MIME[ext] || 'application/octet-stream',
      'cache-control': ext === '.html' ? 'no-cache' : 'public, max-age=0, must-revalidate',
      'service-worker-allowed': '/',
      'x-cuanto-server': '1'
    });
    createReadStream(filePath).pipe(res);
  } catch {
    // SPA fallback
    try {
      const html = await readFile(path.join(ROOT, 'index.html'));
      res.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-cache',
        'x-cuanto-server': '1'
      });
      res.end(html);
    } catch {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('No encontrado');
    }
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);

  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET, OPTIONS',
      'access-control-allow-headers': 'Content-Type'
    });
    return res.end();
  }

  if (url.pathname === '/api/rates') return handleRates(req, res, url);

  return serveStatic(req, res, url);
});

/* ---------- Arranque con puerto a prueba de balas ---------- */

/** ¿Ya hay un Cuánto escuchando en este puerto? */
async function isCuantoRunning(port) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/`, {
      signal: AbortSignal.timeout(1500),
      headers: { accept: 'text/html' }
    });
    return res.headers.get('x-cuanto-server') === '1';
  } catch {
    return false;
  }
}

function tryListen(port) {
  return new Promise((resolve, reject) => {
    const onError = (err) => { server.off('listening', onListening); reject(err); };
    const onListening = () => { server.off('error', onError); resolve(); };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port);
  });
}

/** IPv4 de la red local, para abrir la app desde el teléfono. */
function lanUrls(port) {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const net of list || []) {
      if (net.family === 'IPv4' && !net.internal) out.push(`http://${net.address}:${port}`);
    }
  }
  return out;
}

async function boot() {
  let port = PORT;

  for (let i = 0; i < 20; i++) {
    try {
      await tryListen(port);
      const lan = lanUrls(port);
      console.log(`\n  Cuánto · servidor local`);
      console.log(`  → http://localhost:${port}`);
      if (lan.length) console.log(`  → ${lan[0]}  (para el teléfono, misma red)`);
      console.log(`  → tasas: http://localhost:${port}/api/rates`);
      if (port !== PORT) console.log(`\n  (el puerto ${PORT} estaba ocupado, usé ${port})`);
      console.log('');
      server.on('error', (err) => console.error('  [server]', err.message));
      return;
    } catch (err) {
      if (err.code !== 'EADDRINUSE') throw err;

      // Si el que ocupa el puerto es otro Cuánto, no tiene sentido duplicarlo.
      if (i === 0 && await isCuantoRunning(port)) {
        console.log(`\n  Ya hay un Cuánto corriendo en http://localhost:${port}`);
        console.log(`  Ábrelo, o usa otro puerto:  node server.mjs --port ${port + 1}\n`);
        process.exit(0);
      }

      port++;
    }
  }

  console.error(`\n  No encontré un puerto libre entre ${PORT} y ${PORT + 19}.`);
  console.error(`  Prueba con:  node server.mjs --port 8080\n`);
  process.exit(1);
}

boot().catch((err) => {
  console.error('\n  No se pudo arrancar el servidor:', err.message, '\n');
  process.exit(1);
});

process.on('SIGINT', () => {
  console.log('\n  Hasta luego.\n');
  process.exit(0);
});
