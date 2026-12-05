/* Actualizador por internet.
 *
 * La app compara su versión contra un `version.json` publicado en cualquier
 * hosting estático (Cloudflare Pages, GitHub, el que sea). Si hay una más
 * nueva, ofrece descargar el APK.
 *
 * Android siempre pide confirmar la instalación: nadie puede instalar solo.
 * Esto deja el camino en un toque, no en cero.
 */

import { APP_VERSION } from './version.js';
import { db } from './db.js';

const DAY = 24 * 60 * 60 * 1000;

export function parseVersion(v) {
  return String(v || '')
    .split('.')
    .map((n) => parseInt(n, 10) || 0)
    .slice(0, 3);
}

/** ¿la publicada es más nueva que la que corre? */
export function isNewer(latest, current = APP_VERSION) {
  const a = parseVersion(latest);
  const b = parseVersion(current);
  for (let i = 0; i < 3; i++) {
    if ((a[i] || 0) > (b[i] || 0)) return true;
    if ((a[i] || 0) < (b[i] || 0)) return false;
  }
  return false;
}

function normalizeBase(url) {
  return String(url || '').trim().replace(/\/+$/, '');
}

/**
 * Busca si hay una versión nueva.
 * Sin `force` no consulta más de una vez por día: no tiene sentido golpear el
 * servidor cada vez que se abre la app.
 */
export async function checkForUpdate(baseUrl, { force = false } = {}) {
  const base = normalizeBase(baseUrl);
  if (!base) return { ok: false, reason: 'falta la dirección' };

  if (!force) {
    const last = (await db.getKV('lastUpdateCheck', 0)) || 0;
    if (Date.now() - last < DAY) {
      const cached = await db.getKV('lastUpdate', null);
      if (cached) return { ok: true, ...cached, cached: true };
      return { ok: false, reason: 'recién consultado' };
    }
  }

  try {
    const res = await fetch(`${base}/version.json`, { cache: 'no-store' });
    if (!res.ok) return { ok: false, reason: `el servidor respondió ${res.status}` };

    const data = await res.json();
    const latest = String(data.version || '').trim();
    if (!latest) return { ok: false, reason: 'el version.json no tiene versión' };

    const out = {
      latest,
      current: APP_VERSION,
      hasUpdate: isNewer(latest),
      apkUrl: data.apk ? `${base}/${String(data.apk).replace(/^\/+/, '')}` : '',
      size: Number(data.size) || 0,
      sha256: data.sha256 || ''
    };

    await db.setKV('lastUpdateCheck', Date.now());
    await db.setKV('lastUpdate', out);
    return { ok: true, ...out };
  } catch (err) {
    return { ok: false, reason: 'sin conexión' };
  }
}

/** Abre la descarga del APK. En el APK usa el navegador del sistema. */
export function openDownload(url) {
  if (!url) return false;
  if (globalThis.cordova) {
    // El navegador del sistema descarga; el instalador de Android aparece solo.
    globalThis.open(url, '_system');
    return true;
  }
  globalThis.open(url, '_blank', 'noopener');
  return true;
}
