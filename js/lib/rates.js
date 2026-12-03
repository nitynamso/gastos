/* Tasas BCV y Binance.
   Fuente: el endpoint propio /api/rates (Pages Function o servidor local).
   Si no hay red, se usa la última tasa guardada y se marca como vencida.
   Si el usuario define una tasa manual, esa manda. */

import { db, onChange } from './db.js';
import { state as storeState } from '../store.js';
import { todayKey, addDays } from './dates.js';

const FRESH_MS = 30 * 60 * 1000; // 30 minutos
const SANE_MAX = 100_000_000;     // tasa absurda -> se descarta

export const state = {
  date: '',
  bcv: 0,
  binance: 0,
  binanceBuy: 0,
  binanceSell: 0,
  spreadPct: 0,
  fetchedAt: 0,
  source: '',
  stale: false,
  offline: false,
  manual: false,
  error: null,
  prevBcv: 0,
  prevBinance: 0
};

const listeners = new Set();
export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
function emit() {
  for (const fn of listeners) { try { fn(state); } catch (e) { console.error(e); } }
}

function sane(n) {
  return typeof n === 'number' && Number.isFinite(n) && n > 0.0001 && n < SANE_MAX;
}

function apiBase() {
  // 1) URL absoluta configurada (obligatoria en Cordova/Capacitor, donde el
  //    origen es file:// o https://localhost y no existe /api).
  const custom = storeState.settings?.apiEndpoint?.trim();
  if (custom && /^https?:\/\//i.test(custom)) return custom.replace(/\?.*$/, '');

  // 2) Mismo origen (web normal, o Cloudflare Pages con la Function).
  try { return new URL('api/rates', document.baseURI).toString(); }
  catch { return '/api/rates'; }
}

/** URL completa de consulta. Exportada para poder probarla. */
export function ratesUrl(dateKey) {
  return `${apiBase()}?date=${dateKey}&tz=America/Caracas`;
}

/** Tasa utilizable para una fecha: la del día o, si no existe, la más cercana
 *  hacia atrás (la última publicada). */
export async function rateFor(dateKey) {
  const all = await db.all('rates');
  if (!all.length) return null;
  const exact = all.find((r) => r.date === dateKey);
  if (exact && (sane(exact.bcv) || sane(exact.binance))) return exact;
  const before = all.filter((r) => r.date < dateKey).sort((a, b) => b.date.localeCompare(a.date))[0];
  const after = all.filter((r) => r.date > dateKey).sort((a, b) => a.date.localeCompare(b.date))[0];
  return before || after || null;
}

/** Tasa efectiva del par Bs/USD según la fuente preferida del usuario. */
export function effectiveRate(row, source) {
  if (!row) return 0;
  if (source === 'bcv' && sane(row.bcv)) return row.bcv;
  if (source === 'binance' && sane(row.binance)) return row.binance;
  if (sane(row.binance)) return row.binance;
  if (sane(row.bcv)) return row.bcv;
  return 0;
}

export function labelFor(source) {
  return source === 'bcv' ? 'BCV' : source === 'manual' ? 'Manual' : 'Binance';
}

export function ageLabel(ms) {
  if (!ms) return '';
  const min = Math.floor((Date.now() - ms) / 60000);
  if (min < 2) return 'ahora';
  if (min < 60) return `hace ${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `hace ${h} h`;
  const d = Math.floor(h / 24);
  return `hace ${d} d`;
}

/** Aplica a `state` una fila de la base. */
function applyRow(row, { manual = false } = {}) {
  if (!row) return;
  state.date = row.date;
  state.bcv = sane(row.bcv) ? row.bcv : 0;
  state.binance = sane(row.binance) ? row.binance : 0;
  state.binanceBuy = sane(row.binanceBuy) ? row.binanceBuy : state.binance;
  state.binanceSell = sane(row.binanceSell) ? row.binanceSell : state.binance;
  state.spreadPct = row.spreadPct || 0;
  state.fetchedAt = row.fetchedAt || 0;
  state.source = row.source || 'local';
  state.manual = !!row.manual || manual;
  state.stale = row.date !== todayKey();
  state.offline = false;
  state.error = null;
}

export async function loadLocal(dateKey = todayKey()) {
  const row = await rateFor(dateKey);
  if (row) {
    applyRow(row);
    const prevRow = await rateFor(addDays(row.date, -1));
    state.prevBcv = prevRow?.bcv || 0;
    state.prevBinance = prevRow?.binance || 0;
  }
  emit();
  return row;
}

/** Trae tasas frescas del backend. Nunca lanza: degrada. */
export async function refresh({ force = false } = {}) {
  const cached = await db.get('rates', todayKey());
  if (!force && cached && Date.now() - (cached.fetchedAt || 0) < FRESH_MS) {
    applyRow(cached);
    return state;
  }
  if (navigator.onLine === false) {
    state.offline = true;
    state.stale = true;
    if (!state.bcv && !state.binance) await loadLocal();
    else emit();
    return state;
  }

  try {
    const url = ratesUrl(todayKey());
    const res = await fetch(url, { headers: { Accept: 'application/json' }, cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (data?.offline) throw new Error('sin red');

    const bcv = sane(data?.bcv?.rate) ? data.bcv.rate : 0;
    const binance = sane(data?.binance?.rate) ? data.binance.rate : 0;
    if (!bcv && !binance) throw new Error('respuesta sin tasas');

    const row = {
      date: todayKey(),
      bcv,
      binance,
      binanceBuy: sane(data?.binance?.buy) ? data.binance.buy : binance,
      binanceSell: sane(data?.binance?.sell) ? data.binance.sell : binance,
      spreadPct: Number(data?.binance?.spread_pct) || 0,
      fetchedAt: Date.now(),
      source: data?.sources?.[0] || 'api',
      degraded: !!data?.degraded,
      bcvStale: !!data?.bcv?.stale,
      binanceStale: !!data?.binance?.stale
    };

    await db.put('rates', row, true);
    if (!state.bcv && !state.binance) await loadLocal();
    applyRow(row);
    emit();
    return state;
  } catch (err) {
    const local = await rateFor(todayKey());
    if (local) applyRow(local);
    state.offline = navigator.onLine === false;
    state.stale = true;
    state.error = err?.message || 'sin conexión';
    emit();
    return state;
  }
}

/** Tasa manual: queda guardada como la verdad del día. */
export async function setManual(dateKey, { bcv, binance }) {
  const existing = (await db.get('rates', dateKey)) || { date: dateKey };
  const row = {
    ...existing,
    date: dateKey,
    bcv: sane(bcv) ? bcv : existing.bcv || 0,
    binance: sane(binance) ? binance : existing.binance || 0,
    binanceBuy: sane(binance) ? binance : existing.binanceBuy || 0,
    binanceSell: sane(binance) ? binance : existing.binanceSell || 0,
    fetchedAt: Date.now(),
    source: 'manual',
    manual: true
  };
  await db.put('rates', row, true);
  applyRow(row, { manual: true });
  emit();
  return row;
}

export async function clearManual(dateKey) {
  const row = await db.get('rates', dateKey);
  if (row) {
    await db.put('rates', { ...row, manual: false }, true);
    await refresh({ force: true });
  }
}

/** Cuántas tasas hay guardadas (para el estado offline). */
export async function coverage() {
  const all = await db.all('rates');
  if (!all.length) return { count: 0, from: null, to: null };
  const sorted = all.map((r) => r.date).sort();
  return { count: all.length, from: sorted[0], to: sorted[sorted.length - 1] };
}

onChange((e) => {
  if (e.ns === 'rates') loadLocal(state.date || todayKey());
});
