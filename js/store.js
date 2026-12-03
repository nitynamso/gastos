/* Estado de la app, datos semilla y agregados.
   Todo lo que se muestra se calcula desde IndexedDB; aquí solo se ordena. */

import { db, onChange, uid, requestPersistence } from './lib/db.js';
import { todayKey, monthKeyOf } from './lib/dates.js';
import { convert, divRound } from './lib/money.js';

export const DEFAULT_SETTINGS = {
  name: '',
  defaultCurrency: 'VES',
  rateSource: 'binance',   // 'binance' | 'bcv'
  theme: 'dark',
  tz: 'America/Caracas',
  onboarded: false,
  lastCategoryId: 'c-food',
  lastAccountId: 'a-cash',
  weekStart: 1,
  /** URL absoluta del endpoint de tasas. Vacío = mismo origen (/api/rates).
   *  En Cordova/Capacitor, `file://` no tiene servidor: hay que apuntar aquí
   *  a la función desplegada en Cloudflare. */
  apiEndpoint: ''
};

const PALETTE = ['#FF7A6B','#F5C451','#46D68C','#7C9BFF','#C084FC','#F472B6','#38BDF8','#FB923C','#A3E635','#94A3B8'];

export const SEED_CATEGORIES = [
  { id: 'c-food',    name: 'Comida',        icon: 'food',      color: '#FF7A6B', kind: 'expense', system: true, sort: 1 },
  { id: 'c-market',  name: 'Mercado',       icon: 'cart',      color: '#46D68C', kind: 'expense', system: true, sort: 2 },
  { id: 'c-delivery',name: 'Delivery',      icon: 'bag',       color: '#FB923C', kind: 'expense', system: true, sort: 3 },
  { id: 'c-transport',name:'Transporte',    icon: 'bus',       color: '#7C9BFF', kind: 'expense', system: true, sort: 4 },
  { id: 'c-gas',     name: 'Gasolina',      icon: 'fuel',      color: '#F5C451', kind: 'expense', system: true, sort: 5 },
  { id: 'c-services',name: 'Servicios',     icon: 'bolt',      color: '#C084FC', kind: 'expense', system: true, sort: 6 },
  { id: 'c-health',  name: 'Salud',         icon: 'pill',      color: '#38BDF8', kind: 'expense', system: true, sort: 7 },
  { id: 'c-fun',     name: 'Salidas',       icon: 'glass',     color: '#F472B6', kind: 'expense', system: true, sort: 8 },
  { id: 'c-cravings',name: 'Antojos',       icon: 'candy',     color: '#A3E635', kind: 'expense', system: true, sort: 9 },
  { id: 'c-subs',    name: 'Suscripciones', icon: 'tv',        color: '#94A3B8', kind: 'expense', system: true, sort: 10 },
  { id: 'c-home',    name: 'Casa',          icon: 'house',     color: '#FFB454', kind: 'expense', system: true, sort: 11 },
  { id: 'c-other',   name: 'Otros',         icon: 'box',       color: '#6C7A8E', kind: 'expense', system: true, sort: 99 },
  { id: 'i-salary',  name: 'Sueldo',        icon: 'briefcase', color: '#46D68C', kind: 'income',  system: true, sort: 1 },
  { id: 'i-free',    name: 'Freelance',     icon: 'laptop',    color: '#7C9BFF', kind: 'income',  system: true, sort: 2 },
  { id: 'i-sale',    name: 'Venta',         icon: 'tag',       color: '#F5C451', kind: 'income',  system: true, sort: 3 },
  { id: 'i-remit',   name: 'Remesa',        icon: 'send',      color: '#38BDF8', kind: 'income',  system: true, sort: 4 },
  { id: 'i-gift',    name: 'Regalo',        icon: 'gift',      color: '#F472B6', kind: 'income',  system: true, sort: 5 },
  { id: 'i-other',   name: 'Otros ingresos',icon: 'plus-circle', color: '#94A3B8', kind: 'income', system: true, sort: 99 }
];

export const SEED_ACCOUNTS = [
  { id: 'a-cash',  name: 'Efectivo',   icon: 'cash',  system: true },
  { id: 'a-bank',  name: 'Banco',      icon: 'bank',  system: true },
  { id: 'a-pago',  name: 'Pago móvil', icon: 'phone', system: true },
  { id: 'a-zelle', name: 'Zelle',      icon: 'globe', system: true },
  { id: 'a-usdt',  name: 'Binance',    icon: 'coin',  system: true }
];

/** Iconos con los que nació cada categoría/cuenta (para migrar emojis viejos). */
const SEED_ICONS = Object.fromEntries(
  [...SEED_CATEGORIES, ...SEED_ACCOUNTS].map((x) => [x.id, x.icon])
);

const isIconName = (v) => typeof v === 'string' && /^[\w-]+$/.test(v);

/** Convierte los emojis de versiones anteriores a nombres de icono. */
function migrateIcons(list) {
  let changed = false;
  for (const item of list) {
    const target = SEED_ICONS[item.id];
    if (target && !isIconName(item.icon)) {
      item.icon = target;
      changed = true;
    }
  }
  return changed;
}

export const state = {
  ready: false,
  settings: { ...DEFAULT_SETTINGS },
  cats: [],
  accounts: [],
  tab: 'home',
  version: 0,
  online: navigator.onLine,
  persistence: null
};

const subs = new Set();

export function subscribe(fn) {
  subs.add(fn);
  return () => subs.delete(fn);
}

export function notify(reason = 'update') {
  state.version++;
  for (const fn of subs) {
    try { fn(reason); } catch (e) { console.error('[store]', e); }
  }
}

export async function init() {
  const stored = await db.getKV('settings', null);
  state.settings = { ...DEFAULT_SETTINGS, ...(stored || {}) };

  let cats = await db.all('cats');
  if (!cats.length) {
    cats = SEED_CATEGORIES.map((c) => ({ ...c, createdAt: Date.now() }));
    await db.bulkPut('cats', cats, true);
  } else if (migrateIcons(cats)) {
    await db.bulkPut('cats', cats, true);
  }
  let accounts = await db.all('accounts');
  if (!accounts.length) {
    accounts = SEED_ACCOUNTS.map((a) => ({ ...a, createdAt: Date.now() }));
    await db.bulkPut('accounts', accounts, true);
  } else if (migrateIcons(accounts)) {
    await db.bulkPut('accounts', accounts, true);
  }

  state.cats = cats.sort((a, b) => (a.sort ?? 50) - (b.sort ?? 50));
  state.accounts = accounts;

  applyTheme(state.settings.theme);
  state.ready = true;

  requestPersistence().then((p) => { state.persistence = p; notify('storage'); });
  return state;
}

export async function saveSettings(patch) {
  state.settings = { ...state.settings, ...patch };
  await db.setKV('settings', state.settings);
  if ('theme' in patch) applyTheme(state.settings.theme);
  notify('settings');
  return state.settings;
}

export function applyTheme(theme) {
  const resolved = theme === 'auto'
    ? (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark')
    : theme;
  document.documentElement.dataset.theme = resolved;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = resolved === 'light' ? '#F4F6FA' : '#0A0C10';
}

export function cat(id) {
  return state.cats.find((c) => c.id === id) || { id, name: 'Sin categoría', icon: 'box', color: '#6C7A8E' };
}

export function account(id) {
  return state.accounts.find((a) => a.id === id) || { id, name: '—', icon: 'card' };
}

export function catsOf(kind) {
  return state.cats.filter((c) => c.kind === kind);
}

/* ---------- Escritura ---------- */

/**
 * Crea una transacción con la tasa congelada.
 * @param {object} p
 * @param {'expense'|'income'} p.kind
 * @param {number} p.amountCents  monto en la moneda original
 * @param {'VES'|'USD'} p.currency
 * @param {number} p.rate         unidades de Bs por 1 USD
 * @param {'bcv'|'binance'|'manual'} p.rateSource
 * @param {string} p.day          'YYYY-MM-DD'
 */
export async function addTx(p) {
  const rate = Number(p.rate) || 0;
  if (!(p.amountCents > 0) || !(rate > 0)) throw new Error('monto o tasa inválidos');

  const amountVes = p.currency === 'USD'
    ? convert(p.amountCents, 'USD', 'VES', rate)
    : Math.round(p.amountCents);
  const amountUsd = p.currency === 'USD'
    ? Math.round(p.amountCents)
    : convert(p.amountCents, 'VES', 'USD', rate);

  const tx = {
    id: uid(),
    kind: p.kind,
    amountOriginal: Math.round(p.amountCents),
    currencyOriginal: p.currency,
    rateUsed: rate,
    rateSource: p.rateSource,
    rateDate: p.day,
    amountVes,
    amountUsd,
    categoryId: p.categoryId,
    accountId: p.accountId,
    note: (p.note || '').slice(0, 240),
    day: p.day,
    month: monthKeyOf(p.day),
    ts: Date.now(),
    createdAt: Date.now(),
    updatedAt: Date.now(),
    deletedAt: null,
    hasShot: !!p.shot
  };

  await db.saveTx(tx);
  if (p.shot) await db.putShot(tx.id, p.shot);
  await saveSettings({ lastCategoryId: p.categoryId, lastAccountId: p.accountId });
  return tx;
}

/** Actualiza monto/moneda/tasa/categoría de una transacción existente,
 *  recalculando los valores derivados. */
export async function updateTx(id, patch) {
  const tx = await db.get('tx', id);
  if (!tx) return null;
  const merged = { ...tx, ...patch };
  if ('amountCents' in patch || 'currency' in patch || 'rate' in patch) {
    const d = describeAmount(merged.amountCents, merged.currency, merged.rate);
    merged.amountVes = d.ves;
    merged.amountUsd = d.usd;
    merged.amountOriginal = Math.round(merged.amountCents);
    merged.currencyOriginal = merged.currency;
  }
  if (patch.day) {
    merged.month = monthKeyOf(patch.day);
    merged.rateDate = patch.day;
  }
  merged.updatedAt = Date.now();
  await db.saveTx(merged);
  return merged;
}

export function describeAmount(cents, currency, rate) {
  if (currency === 'USD') {
    return { ves: convert(cents, 'USD', 'VES', rate), usd: Math.round(cents) };
  }
  return { ves: Math.round(cents), usd: convert(cents, 'VES', 'USD', rate) };
}

/**
 * Tasa con la que se guarda una EDICIÓN.
 * Un movimiento no se re-valora solo porque hoy el dólar valga otra cosa: se
 * conserva la tasa original salvo que el usuario la cambie a mano o lo mueva
 * de día.
 *
 * @param {object} tx        movimiento original
 * @param {{day:string, rateSource:string, touched:boolean}} draft
 * @param {number} resolved  tasa del día resuelta ahora
 */
export function rateForEdit(tx, { day, rateSource, touched }, resolved) {
  const sameDay = day === tx.day;
  const sameSource = rateSource === tx.rateSource;
  const original = Number(tx.rateUsed) > 0;
  return !touched && sameDay && sameSource && original ? tx.rateUsed : resolved;
}

/* ---------- Agregados ---------- */

export function emptyTotals() {
  return { expenseVes: 0, expenseUsd: 0, incomeVes: 0, incomeUsd: 0, count: 0 };
}

export function sum(list) {
  const t = emptyTotals();
  for (const tx of list) {
    if (tx.kind === 'income') {
      t.incomeVes += tx.amountVes;
      t.incomeUsd += tx.amountUsd;
    } else {
      t.expenseVes += tx.amountVes;
      t.expenseUsd += tx.amountUsd;
    }
    t.count++;
  }
  t.netVes = t.incomeVes - t.expenseVes;
  t.netUsd = t.incomeUsd - t.expenseUsd;
  return t;
}

/** Tasa de los movimientos ya guardados.
 *  No consulta la tasa de hoy: si todos usaron la misma, devuelve esa tal cual;
 *  si no, la implícita (que es solo una aproximación por el redondeo a céntimos). */
export function impliedRate(list, kind = 'expense') {
  let ves = 0;
  let usd = 0;
  const sources = new Set();
  const used = new Set();
  for (const t of list) {
    if (kind && t.kind !== kind) continue;
    ves += t.amountVes;
    usd += t.amountUsd;
    sources.add(t.rateSource);
    used.add(t.rateUsed);
  }
  if (!ves || !usd) return null;

  const exact = used.size === 1;
  return {
    rate: exact ? [...used][0] : ves / usd,
    exact,
    source: sources.size === 1 ? [...sources][0] : 'mixta',
    mixed: sources.size > 1 || used.size > 1
  };
}

/** Agrupa por día conservando el orden descendente. */
export function groupByDay(list) {
  const map = new Map();
  for (const tx of list) {
    if (!map.has(tx.day)) map.set(tx.day, []);
    map.get(tx.day).push(tx);
  }
  for (const arr of map.values()) arr.sort((a, b) => b.ts - a.ts);
  return [...map.entries()].sort((a, b) => b[0].localeCompare(a[0]));
}

export function byCategory(list, kind = 'expense') {
  const map = new Map();
  let total = 0;
  for (const tx of list) {
    if (tx.kind !== kind) continue;
    const cur = map.get(tx.categoryId) || { id: tx.categoryId, ves: 0, usd: 0, count: 0 };
    cur.ves += tx.amountVes;
    cur.usd += tx.amountUsd;
    cur.count++;
    total += tx.amountVes;
    map.set(tx.categoryId, cur);
  }
  const rows = [...map.values()].sort((a, b) => b.ves - a.ves);
  for (const r of rows) r.pct = total ? r.ves / total : 0;
  return { rows, total };
}

/** Suma por día para una lista de claves (rellena ceros). */
export function bucketByDay(list, days, kind = 'expense') {
  const map = new Map(days.map((d) => [d, { day: d, ves: 0, usd: 0, count: 0 }]));
  for (const tx of list) {
    if (kind !== 'all' && tx.kind !== kind) continue;
    const b = map.get(tx.day);
    if (!b) continue;
    b.ves += tx.amountVes;
    b.usd += tx.amountUsd;
    b.count++;
  }
  return days.map((d) => map.get(d));
}

export function bucketByMonth(list, months, kind = 'expense') {
  const map = new Map(months.map((m) => [m, { month: m, ves: 0, usd: 0, count: 0 }]));
  for (const tx of list) {
    if (kind !== 'all' && tx.kind !== kind) continue;
    const b = map.get(tx.month);
    if (!b) continue;
    b.ves += tx.amountVes;
    b.usd += tx.amountUsd;
    b.count++;
  }
  return months.map((m) => map.get(m));
}

export function dayOfWeekPattern(list, kind = 'expense') {
  const sums = new Array(7).fill(0);
  for (const tx of list) {
    if (kind !== 'all' && tx.kind !== kind) continue;
    const [y, m, d] = tx.day.split('-').map(Number);
    const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    sums[dow] += tx.amountVes;
  }
  return sums;
}

export function topDays(list, kind = 'expense', n = 5) {
  const map = new Map();
  for (const tx of list) {
    if (kind !== 'all' && tx.kind !== kind) continue;
    map.set(tx.day, (map.get(tx.day) || 0) + tx.amountVes);
  }
  return [...map.entries()].sort((a, b) => b[1] - a[1]).slice(0, n);
}

/** Promedio de gasto diario, contando solo días con movimiento. */
export function avgPerActiveDay(list, kind = 'expense') {
  const days = new Set();
  let total = 0;
  for (const tx of list) {
    if (kind !== 'all' && tx.kind !== kind) continue;
    days.add(tx.day);
    total += tx.amountVes;
  }
  return { avg: days.size ? divRound(total, days.size) : 0, days: days.size, total };
}

export { PALETTE };
export { uid };

onChange(() => notify('db'));
