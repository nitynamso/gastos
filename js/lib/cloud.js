/* Respaldo en la nube (el Django de cloud/).
 *
 * Lo que se sube es EXACTAMENTE lo mismo que el respaldo local: el JSON de
 * exportAll(). Así un respaldo bajado de la nube se restaura con el mismo
 * botón que uno hecho a mano.
 *
 * La sesión es un token por teléfono. Se puede revocar desde el servidor.
 */

import { db } from './db.js';

const K_TOKEN = 'cloudToken';
const K_EMAIL = 'cloudEmail';
const K_LAST = 'cloudLast';

/** Sin configurar, apunta al dominio de la nube. */
export const CLOUD_URL_DEFAULT = 'https://sync.cuanto.neoweb.lat';

export function cloudBaseUrl(settings) {
  const url = (settings?.cloudUrl || CLOUD_URL_DEFAULT).trim();
  return url.replace(/\/+$/, '');
}

async function api(base, path, { method = 'GET', token = '', body = null } = {}) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Token ${token}` } : {})
    },
    body: body ? JSON.stringify(body) : undefined
  });

  let data = {};
  try { data = await res.json(); } catch (_) { /* respuesta sin cuerpo */ }

  if (!res.ok) throw new Error(data.error || `El servidor respondió ${res.status}`);
  return data;
}

/** El servidor está arriba y respondiendo. */
export async function cloudHealth(settings) {
  try {
    const r = await api(cloudBaseUrl(settings), '/api/health');
    return !!r.ok;
  } catch (_) {
    return false;
  }
}

export async function getSession() {
  const [token, email, last] = await Promise.all([
    db.getKV(K_TOKEN, ''),
    db.getKV(K_EMAIL, ''),
    db.getKV(K_LAST, 0)
  ]);
  return { token: token || '', email: email || '', last: Number(last) || 0 };
}

/**
 * Entra con correo y contraseña. Devuelve además lo que hay en el servidor,
 * para que la app pueda ofrecer recuperarlo si esto está vacío.
 */
export async function cloudLogin(settings, email, password) {
  const entrada = String(email || '').trim().toLowerCase();
  if (!entrada || !password) throw new Error('Escribí el correo y la contraseña');

  const res = await api(cloudBaseUrl(settings), '/api/login', {
    method: 'POST',
    body: { email: entrada, password }
  });

  await db.setKV(K_TOKEN, res.token);
  await db.setKV(K_EMAIL, res.email || entrada);
  if (res.updatedAt) await db.setKV(K_LAST, Date.parse(res.updatedAt) || Date.now());

  return {
    token: res.token,
    email: res.email || entrada,
    tieneRespaldo: !!res.updatedAt,
    updatedAt: res.updatedAt || null,
    bytes: res.bytes || 0
  };
}

/**
 * Crea la cuenta desde la app y entra directo.
 * El servidor valida el correo y que la clave tenga 8 caracteres o más.
 */
export async function cloudRegister(settings, email, password, code) {
  const entrada = String(email || '').trim().toLowerCase();
  if (!entrada || !entrada.includes('@')) throw new Error('Poné un correo válido');
  if (String(password || '').length < 8) throw new Error('La contraseña tiene que tener al menos 8 caracteres');
  if (!String(code || '').trim()) throw new Error('Falta el código de invitación');

  const res = await api(cloudBaseUrl(settings), '/api/register', {
    method: 'POST',
    body: { email: entrada, password, code: String(code).trim() }
  });

  await db.setKV(K_TOKEN, res.token);
  await db.setKV(K_EMAIL, res.email || entrada);
  await db.setKV(K_LAST, 0);

  return { token: res.token, email: res.email || entrada };
}

export async function cloudLogout() {
  await db.setKV(K_TOKEN, '');
  await db.setKV(K_EMAIL, '');
  await db.setKV(K_LAST, 0);
}

/** Sube el respaldo completo. */
export async function uploadBackup(settings) {
  const { token } = await getSession();
  if (!token) throw new Error('Primero iniciá sesión');

  const data = await db.exportAll();
  const res = await api(cloudBaseUrl(settings), '/api/backup', {
    method: 'PUT',
    token,
    body: { data }
  });

  const cuando = res.updatedAt ? Date.parse(res.updatedAt) : Date.now();
  await db.setKV(K_LAST, cuando);

  return { updatedAt: res.updatedAt || null, bytes: res.bytes || 0, cuando };
}

/** Baja el respaldo del servidor. null si no hay nada guardado. */
export async function downloadBackup(settings) {
  const { token } = await getSession();
  if (!token) throw new Error('Primero iniciá sesión');

  const res = await api(cloudBaseUrl(settings), '/api/backup', { token });
  if (!res.data) return { data: null, updatedAt: null, bytes: 0 };

  return { data: res.data, updatedAt: res.updatedAt || null, bytes: res.bytes || 0 };
}

/**
 * ¿Conviene subir ahora?
 * Solo por Wi-Fi: subir el respaldo con datos móviles gasta y no hace falta.
 * Si no se puede saber la red (navegador), se sube igual.
 */
export function canUploadNow() {
  const c = globalThis.navigator?.connection;
  const tipo = c?.type || globalThis.navigator?.connection?.effectiveType;

  // Con el plugin de Cordova: 'wifi' | 'cellular' | 'none' ...
  if (typeof tipo === 'string' && tipo !== 'unknown') {
    if (tipo === 'none') return false;
    if (tipo === 'cellular' || tipo === '4g' || tipo === '3g' || tipo === '2g') return false;
  }

  // Sin información (navegador de escritorio): se sube.
  return true;
}
