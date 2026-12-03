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
    'cache-control': 'no-store'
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
    console.log(`[rates] ${date} · BCV ${payload.bcv.rate || '—'} · Binance ${payload.binance.rate || '—'}${payload.degraded ? ' (degradado)' : ''}`);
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
      'service-worker-allowed': '/'
    });
    createReadStream(filePath).pipe(res);
  } catch {
    // SPA fallback
    try {
      const html = await readFile(path.join(ROOT, 'index.html'));
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' });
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

server.listen(PORT, () => {
  console.log(`\n  Cuánto · servidor local`);
  console.log(`  → http://localhost:${PORT}`);
  console.log(`  → tasas: http://localhost:${PORT}/api/rates\n`);
});
