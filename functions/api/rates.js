/* Cloudflare Pages Function: GET /api/rates
   - Cachea con la Cache API (sin bindings, sin configuración).
   - El día de hoy expira en ~20 min; días pasados son inmutables.
   - Si todo falla, devuelve la última copia buena con stale:true. */

import { collectRates } from './_core.js';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type'
};

function todayInCaracas() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Caracas', year: 'numeric', month: '2-digit', day: '2-digit'
  }).format(new Date());
}

function cacheKey(date) {
  return new Request(`https://rates.internal/${date}`, { method: 'GET' });
}

function json(body, status = 200, extra = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      ...CORS,
      ...extra
    }
  });
}

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS });
}

export async function onRequestGet(context) {
  const { request } = context;
  const url = new URL(request.url);
  const date = url.searchParams.get('date') || todayInCaracas();
  const debug = url.searchParams.get('debug') === '1';
  const today = todayInCaracas();

  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > today) {
    return json({ error: 'fecha inválida' }, 400);
  }

  const cache = caches.default;
  const key = cacheKey(date);
  const hit = await cache.match(key);

  if (hit) {
    const body = await hit.json();
    if (!debug && !body.degraded) {
      return json({ ...body, cached: true }, 200, { 'cache-control': 'public, max-age=300' });
    }
  }

  let payload;
  try {
    payload = await collectRates({
      date,
      previous: hit ? await hit.clone().json() : null,
      debug
    });
  } catch (err) {
    if (hit) {
      return json({ ...(await hit.json()), stale: true, error: String(err?.message || err) }, 200);
    }
    return json({ error: 'sin datos de tasa', detail: String(err?.message || err) }, 503);
  }

  // Solo se cachea lo que se ve sano.
  if (!payload.degraded) {
    const isToday = date === today;
    const ttl = isToday ? 60 * 20 : 60 * 60 * 24 * 30;
    const toCache = new Response(JSON.stringify(payload), {
      headers: {
        'content-type': 'application/json',
        'cache-control': `public, max-age=${ttl}`
      }
    });
    context.waitUntil?.(cache.put(key, toCache));
    return json(payload, 200, { 'cache-control': `public, max-age=${Math.min(ttl, 300)}` });
  }

  return json(payload, 200, { 'cache-control': 'no-store' });
}
