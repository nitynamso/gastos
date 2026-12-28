/* Estado de la app, datos semilla y agregados.
   Todo lo que se muestra se calcula desde IndexedDB; aquí solo se ordena. */

import { db, onChange, uid, requestPersistence } from './lib/db.js';
import { todayKey, monthKeyOf, addPeriod } from './lib/dates.js';
import { convert, divRound } from './lib/money.js';
import { paletteFor, PALETTE_KEYS } from './lib/palette.js';
import { BUILD } from './lib/build.js';

export const DEFAULT_SETTINGS = {
  name: '',
  defaultCurrency: 'VES',
  rateSource: 'binance',   // 'binance' (paralelo/promedio) | 'bcv' | 'manual'
  /** Qué muestra el hero de la pantalla Hoy: gastos o ingresos. */
  homeKind: 'expense',
  theme: 'dark',
  /** Paleta de color: id de PRESETS o 'custom'. */
  palette: 'default',
  customColor: '#22D3EE',
  /** Dónde se publican version.json y el APK (vacío = sin actualizador). */
  updateUrl: BUILD.updateUrl,
  /** Servidor del respaldo en la nube. Vacío usa el dominio por defecto. */
  cloudUrl: '',
  tz: 'America/Caracas',
  onboarded: false,
  lastCategoryId: 'c-food',
  lastAccountId: 'a-cash',
  weekStart: 1,
  /** Resumen de deudas: 'owe' lo que debo, 'owed' lo que me deben. */
  debtsView: 'owe',
  /** Recordatorio diario para no olvidarse de registrar (solo APK). */
  reminderEnabled: true,
  reminderTime: '21:00',
  /** Aviso un día antes de cada deuda con fecha (solo APK). */
  debtRemindersEnabled: true,
  /** Resumen de la semana el domingo al mediodía (solo APK). */
  weeklySummaryEnabled: true,
  /** Aviso de las pantallas que vendo (solo APK, canal personal). */
  saleRemindersEnabled: true,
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
  services: [],
  /** Último resultado del actualizador (o null). */
  update: null,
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

  // Direcciones de actualizador de antes: se pasan al canal de esta compilación.
  const VIEJAS = ['https://cuanto.neoweb.lat', 'https://update.cuanto.neoweb.lat'];
  if (VIEJAS.includes(state.settings.updateUrl) && state.settings.updateUrl !== BUILD.updateUrl) {
    state.settings.updateUrl = BUILD.updateUrl;
  }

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

  // Servicios base la primera vez; después manda lo que haya el usuario.
  // En el canal público el módulo ni existe: no se siembra nada.
  let services = BUILD.services ? await db.all('services') : [];
  if (BUILD.services && !services.filter((s) => !s.deletedAt).length) {
    services = SEED_SERVICES.map((s) => normalizeService({ ...s, currency: 'USD', createdAt: Date.now(), deletedAt: null }));
    await db.bulkPut('services', services, true);
  }
  state.services = services
    .map(normalizeService)
    .filter((s) => s && !s.deletedAt)
    .sort((a, b) => (a.sort ?? 50) - (b.sort ?? 50));

  applyTheme(state.settings.theme);
  state.ready = true;

  requestPersistence().then((p) => { state.persistence = p; notify('storage'); });
  return state;
}

export async function saveSettings(patch) {
  state.settings = { ...state.settings, ...patch };
  await db.setKV('settings', state.settings);
  if ('theme' in patch || 'palette' in patch || 'customColor' in patch) {
    applyTheme(state.settings.theme);
  }
  notify('settings');
  return state.settings;
}

export function applyTheme(theme, settings = state.settings) {
  const resolved = theme === 'auto'
    ? (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark')
    : theme;
  document.documentElement.dataset.theme = resolved;

  // Paleta de color: si el usuario eligió una, se pisan las variables.
  const vars = paletteFor(settings, resolved);
  const style = document.documentElement?.style;
  if (typeof style?.setProperty === 'function' && typeof style?.removeProperty === 'function') {
    for (const key of PALETTE_KEYS) {
      if (vars && vars[key]) style.setProperty(key, vars[key]);
      else style.removeProperty(key);
    }
  }

  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.content = vars?.['--bg'] || (resolved === 'light' ? '#F4F6FA' : '#0A0C10');
  }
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
  // La última moneda usada pasa a ser la del próximo registro: elegís Bs o $
  // en la hoja y la app lo recuerda sola, sin pasar por Ajustes.
  await saveSettings({ lastCategoryId: p.categoryId, lastAccountId: p.accountId, defaultCurrency: p.currency });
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

/* ---------- Deudas ---------- */

/**
 * Normaliza una deuda: los abonos viven en `payments`.
 * Las deudas creadas antes de los abonos guardaban un único pago suelto
 * (`paidTxId`); se convierten aquí sin perder nada.
 */
export function normalizeDebt(debt) {
  if (!debt) return null;

  // 'owe' = yo debo · 'owed' = me deben. Las deudas viejas son 'owe'.
  const dir = debt.dir === 'owed' ? 'owed' : 'owe';
  const base = debt.dir === dir ? debt : { ...debt, dir };

  if (Array.isArray(base.payments)) return base;

  const payments = (base.paidAt && base.paidTxId)
    ? [{
        id: `p-${base.paidTxId}`,
        amountCents: base.amountCents,
        day: base.paidDay || null,
        rate: base.ratePaid || 0,
        rateSource: null,
        txId: base.paidTxId,
        createdAt: base.paidAt
      }]
    : [];

  return { ...base, payments };
}

/** Lo que ya abonaste, en la moneda de la deuda. */
export function debtPaidCents(debt) {
  const d = normalizeDebt(debt);
  return (d?.payments || []).reduce((a, p) => a + (Number(p.amountCents) || 0), 0);
}

/** El saldo: lo que falta pagar. Nunca negativo. */
export function debtRemainingCents(debt) {
  const d = normalizeDebt(debt);
  return Math.max(0, Math.round(d.amountCents) - debtPaidCents(d));
}

/** ¿Ya se terminó de pagar? */
export function isDebtSettled(debt) {
  const d = normalizeDebt(debt);
  return debtRemainingCents(d) === 0 && debtPaidCents(d) > 0;
}

/**
 * Una deuda NO es un gasto. Vive en su propio almacén y no entra en ningún
 * total hasta que la pagas. Cada abono crea su propia transacción real.
 *
 * @param {object} p
 * @param {string} p.what          qué es / a quién le debes
 * @param {number} p.amountCents   monto en la moneda original
 * @param {'VES'|'USD'} p.currency
 * @param {string} [p.dueDate]     'YYYY-MM-DD' (opcional)
 * @param {number} [p.rateRef]     tasa de referencia al anotarla (solo para mostrar)
 */
export async function addDebt(p) {
  const amountCents = Math.round(Number(p.amountCents) || 0);
  if (!(amountCents > 0)) throw new Error('el monto tiene que ser mayor que cero');

  const debt = {
    id: uid(),
    what: (p.what || '').trim().slice(0, 120) || 'Deuda',
    dir: p.dir === 'owed' ? 'owed' : 'owe',
    amountCents,
    currency: p.currency === 'USD' ? 'USD' : 'VES',
    categoryId: p.categoryId || 'c-other',
    accountId: p.accountId || state.settings.lastAccountId || 'a-cash',
    dueDate: p.dueDate || null,
    note: (p.note || '').slice(0, 240),
    rateRef: Number(p.rateRef) || 0,
    rateRefSource: p.rateRefSource || null,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    payments: [],
    paidAt: null,
    paidDay: null,
    deletedAt: null
  };

  await db.saveDebt(debt);
  notify('debts');
  return debt;
}

export async function updateDebt(id, patch) {
  const debt = normalizeDebt(await db.get('debts', id));
  if (!debt) return null;

  const merged = { ...debt, ...patch };
  if (patch.amountCents != null) merged.amountCents = Math.round(Number(patch.amountCents) || 0);
  if (!(merged.amountCents > 0)) throw new Error('el monto tiene que ser mayor que cero');

  // No se puede dejar el total por debajo de lo que ya abonaste.
  const abonado = debtPaidCents(merged);
  if (merged.amountCents < abonado) {
    throw new Error('el monto no puede ser menor que lo ya abonado');
  }

  merged.updatedAt = Date.now();
  await db.saveDebt(merged);
  notify('debts');
  return merged;
}

export async function deleteDebt(id) {
  await db.deleteDebt(id);
  notify('debts');
}

export async function listDebts() {
  return (await db.listDebts()).map(normalizeDebt);
}

export async function getDebt(id) {
  return normalizeDebt(await db.get('debts', id));
}

/**
 * Registra un abono: crea el gasto real de esa parte, con la tasa del día del
 * abono, y lo suma a la lista de pagos de la deuda.
 *
 * Sin `amountCents` abona todo el saldo (equivale a "pagar la deuda").
 */
export async function payDebt(id, { amountCents, day, rate, rateSource, accountId, note } = {}) {
  const debt = normalizeDebt(await db.get('debts', id));
  if (!debt) throw new Error('esa deuda ya no existe');

  const remaining = debtRemainingCents(debt);
  if (remaining <= 0) throw new Error('esa deuda ya está paga');

  // No se puede abonar de más: se ajusta al saldo.
  const amount = Math.min(remaining, Math.round(Number(amountCents) || remaining));
  if (!(amount > 0)) throw new Error('el abono tiene que ser mayor que cero');

  const tx = await addTx({
    // Si me deben a mí, cobrar es plata que ENTRA; si debo, pagar es plata que sale.
    kind: debt.dir === 'owed' ? 'income' : 'expense',
    amountCents: amount,
    currency: debt.currency,
    rate,
    rateSource,
    categoryId: debt.categoryId,
    accountId: accountId || debt.accountId,
    note: note ?? debt.what,
    day
  });

  const payment = {
    id: uid(),
    amountCents: amount,
    day,
    rate: Number(rate) || 0,
    rateSource,
    txId: tx.id,
    createdAt: Date.now()
  };

  debt.payments = [...debt.payments, payment];
  debt.updatedAt = Date.now();

  const left = debtRemainingCents(debt);
  debt.paidAt = left === 0 ? Date.now() : null;
  debt.paidDay = left === 0 ? day : null;

  await db.saveDebt(debt);
  notify('debts');

  return { debt, tx, payment, remaining: left };
}

/** Borra un abono concreto y el gasto que había generado. */
export async function removeDebtPayment(debtId, paymentId) {
  const debt = normalizeDebt(await db.get('debts', debtId));
  if (!debt) throw new Error('esa deuda ya no existe');

  const payment = debt.payments.find((p) => p.id === paymentId);
  if (!payment) return debt;

  if (payment.txId) await db.deleteTx(payment.txId);

  debt.payments = debt.payments.filter((p) => p.id !== paymentId);
  debt.updatedAt = Date.now();

  const left = debtRemainingCents(debt);
  debt.paidAt = left === 0 && debt.payments.length ? Date.now() : null;
  debt.paidDay = left === 0 ? (debt.payments[debt.payments.length - 1]?.day || null) : null;

  await db.saveDebt(debt);
  notify('debts');
  return debt;
}

/** Deshace TODOS los abonos de una deuda (vuelve a quedar como nueva). */
export async function unpayDebt(id) {
  const debt = normalizeDebt(await db.get('debts', id));
  if (!debt || !debt.payments.length) return null;

  for (const p of debt.payments) {
    if (p.txId) await db.deleteTx(p.txId);
  }

  debt.payments = [];
  debt.paidAt = null;
  debt.paidDay = null;
  debt.paidTxId = null;
  debt.ratePaid = null;
  debt.updatedAt = Date.now();

  await db.saveDebt(debt);
  notify('debts');
  return debt;
}

/**
 * Totales de lo que falta pagar. Se cuenta el SALDO de cada deuda, no su monto
 * original: si ya abonaste la mitad, solo la otra mitad es deuda.
 * Los dólares se convierten con la tasa de hoy (`rate`), no con la de cuando
 * anotaste la deuda: lo que debes es lo que cuesta hoy.
 */
export function debtTotals(list, rate = 0) {
  const today = todayKey(state.settings.tz);
  const out = { pending: 0, partial: 0, paid: 0, ves: 0, usd: 0, overdue: 0, hasUsd: false };

  for (const raw of list) {
    const d = normalizeDebt(raw);
    const remaining = debtRemainingCents(d);
    const abonado = debtPaidCents(d);

    if (remaining <= 0) { out.paid++; continue; }

    out.pending++;
    if (abonado > 0) out.partial++;
    if (d.currency === 'USD') out.hasUsd = true;

    const r = Number(rate) > 0 ? Number(rate) : Number(d.rateRef) || 0;
    out.ves += describeAmount(remaining, d.currency, r).ves;
    out.usd += describeAmount(remaining, d.currency, r).usd;

    if (d.dueDate && d.dueDate < today) out.overdue++;
  }

  return out;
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

/* ---------- Servicios: pantallas que vendo ----------
 *
 * Tres niveles, tal como es en la vida real:
 *   servicio (Netflix) → cuenta real (correo) → puesto (perfil o miembro extra)
 * El puesto se alquila a un cliente por N meses; la venta es quién está
 * sentado ahí y hasta cuándo.
 */

export const SEED_SERVICES = [
  { id: 's-netflix', name: 'Netflix', color: '#E50914', sort: 1 },
  { id: 's-disney', name: 'Disney+', color: '#0A6CF5', sort: 2 },
  { id: 's-crunchy', name: 'Crunchyroll', color: '#F47521', sort: 3 },
  { id: 's-spotify', name: 'Spotify', color: '#1DB954', sort: 4 }
];

/** Precio por defecto de cada tipo de puesto, en centavos de dólar. */
const DEFAULT_PROFILE_PRICE = 500; // $5
const DEFAULT_EXTRA_PRICE = 600;   // $6

export function normalizeService(s) {
  if (!s) return null;
  return {
    ...s,
    currency: s.currency === 'VES' ? 'VES' : 'USD',
    profilePrice: Number.isFinite(Number(s.profilePrice)) ? Number(s.profilePrice) : DEFAULT_PROFILE_PRICE,
    extraPrice: Number.isFinite(Number(s.extraPrice)) ? Number(s.extraPrice) : DEFAULT_EXTRA_PRICE,
    sort: Number(s.sort) || 50
  };
}

export function normalizeSub(s) {
  if (!s) return null;
  return {
    ...s,
    profiles: Math.max(0, Number(s.profiles) || 0),
    extras: Math.max(0, Number(s.extras) || 0)
  };
}

export function normalizeSlot(s) {
  if (!s) return null;
  return {
    ...s,
    type: s.type === 'extra' ? 'extra' : 'profile',
    index: Number(s.index) || 1,
    label: typeof s.label === 'string' ? s.label.slice(0, 40) : ''
  };
}

/**
 * Cómo se llama un puesto. En el negocio son "pantallas": se muestran así
 * salvo que el dueño le haya puesto un nombre propio.
 */
export function slotName(slot) {
  const s = normalizeSlot(slot);
  if (!s) return 'Pantalla';
  if (s.label) return s.label;
  return s.type === 'extra' ? `Extra ${s.index}` : `Pantalla ${s.index}`;
}

/** Cambia el nombre y/o el tipo de un puesto. */
export async function updateSlot(id, { label, type } = {}) {
  const slot = normalizeSlot(await db.get('slots', id));
  if (!slot) throw new Error('ese puesto no existe');

  const next = normalizeSlot({
    ...slot,
    label: label !== undefined ? String(label).trim().slice(0, 40) : slot.label,
    type: type === 'extra' || type === 'profile' ? type : slot.type,
    updatedAt: Date.now()
  });

  await db.put('slots', next, true);
  notify('subs');
  return next;
}

/** Renumera los puestos de un tipo para que no queden huecos (1, 2, 4…). */
async function renumberSlots(subId, type) {
  const lista = (await listSlots(subId))
    .filter((s) => s.type === type)
    .sort((a, b) => a.index - b.index);

  let n = 1;
  for (const s of lista) {
    if (s.index !== n) await db.put('slots', { ...s, index: n }, true);
    n++;
  }
}

/**
 * Borra una pantalla de la cuenta.
 * Si está ocupada no se puede: primero se suspende, así no queda un cliente
 * colgado de un puesto que ya no existe.
 */
export async function deleteSlot(id) {
  const slot = normalizeSlot(await db.get('slots', id));
  if (!slot) return;

  const sales = await listSales();
  if (activeSaleOf(sales, id)) {
    throw new Error('esa pantalla está ocupada: suspendela primero');
  }

  const sub = normalizeSub(await db.get('subs', slot.subId));

  await db.put('slots', { ...slot, deletedAt: Date.now() }, true);

  // La cuenta baja su cuenta de puestos para que no se vuelva a crear sola.
  if (sub) {
    const patch = slot.type === 'extra'
      ? { extras: Math.max(0, sub.extras - 1) }
      : { profiles: Math.max(0, sub.profiles - 1) };

    await db.put('subs', { ...sub, ...patch, updatedAt: Date.now() }, true);
  }

  await renumberSlots(slot.subId, slot.type);
  notify('subs');
}

export function normalizeSale(s) {
  if (!s) return null;
  return {
    ...s,
    status: s.status === 'released' ? 'released' : 'active',
    months: Number(s.months) || 1,
    clientPhone: typeof s.clientPhone === 'string' ? s.clientPhone.slice(0, 20) : ''
  };
}

export async function listServices() {
  const all = (await db.all('services')).map(normalizeService).filter((s) => s && !s.deletedAt);
  return all.sort((a, b) => (a.sort ?? 50) - (b.sort ?? 50) || a.name.localeCompare(b.name));
}

export async function addService({ name, color = '#22D3EE', profilePrice, extraPrice, currency = 'USD' } = {}) {
  const clean = String(name || '').trim().slice(0, 40);
  if (!clean) throw new Error('poné el nombre del servicio');

  const service = normalizeService({
    id: uid(),
    name: clean,
    color,
    currency,
    profilePrice: profilePrice ?? DEFAULT_PROFILE_PRICE,
    extraPrice: extraPrice ?? DEFAULT_EXTRA_PRICE,
    sort: (await listServices()).length + 1,
    createdAt: Date.now(),
    deletedAt: null
  });

  await db.put('services', service, true);
  notify('subs');
  return service;
}

export async function updateService(id, patch) {
  const cur = normalizeService(await db.get('services', id));
  if (!cur) return null;
  const next = normalizeService({ ...cur, ...patch, id, updatedAt: Date.now() });
  await db.put('services', next, true);
  notify('subs');
  return next;
}

export async function deleteService(id) {
  const cur = await db.get('services', id);
  if (!cur) return;
  await db.put('services', { ...cur, deletedAt: Date.now() }, true);
  notify('subs');
}

export async function listSubs(serviceId = null) {
  const all = (await db.all('subs')).map(normalizeSub).filter((s) => s && !s.deletedAt);
  return serviceId ? all.filter((s) => s.serviceId === serviceId) : all;
}

/**
 * Crea una cuenta real y sus puestos de una vez.
 * Los "miembros extra" son los que da Netflix aparte de los perfiles.
 */
export async function addSub({ serviceId, email = '', profiles = 4, extras = 0 } = {}) {
  if (!serviceId) throw new Error('falta el servicio');

  const sub = normalizeSub({
    id: uid(),
    serviceId,
    email: String(email || '').trim().slice(0, 120),
    profiles,
    extras,
    createdAt: Date.now(),
    deletedAt: null
  });

  await db.put('subs', sub, true);

  const slots = [];
  for (let i = 1; i <= sub.profiles; i++) {
    slots.push({ id: uid(), subId: sub.id, type: 'profile', index: i, createdAt: Date.now() });
  }
  for (let i = 1; i <= sub.extras; i++) {
    slots.push({ id: uid(), subId: sub.id, type: 'extra', index: i, createdAt: Date.now() });
  }
  if (slots.length) await db.bulkPut('slots', slots, true);

  notify('subs');
  return { sub, slots };
}

export async function listSlots(subId = null) {
  const all = (await db.all('slots')).map(normalizeSlot).filter((s) => s && !s.deletedAt);
  const list = subId ? all.filter((s) => s.subId === subId) : all;
  return list.sort((a, b) => (a.type === b.type ? a.index - b.index : a.type === 'profile' ? -1 : 1));
}

/**
 * Ajusta los puestos de un tipo (perfiles o extras) al número pedido.
 * Si hay que sacar, solo se sacan los que están LIBRES: no se puede echar a
 * alguien que está pagando sin suspenderlo primero.
 */
async function syncSlots(sub, slots, type, sales, desired) {
  const actuales = slots.filter((s) => s.type === type);
  const sobra = actuales.length - desired;

  if (sobra > 0) {
    const libres = actuales
      .filter((s) => !activeSaleOf(sales, s.id))
      .sort((a, b) => b.index - a.index) // se van los últimos primero
      .slice(0, sobra);

    if (libres.length < sobra) {
      const ocupados = sobra - libres.length;
      throw new Error(`no podés dejar ${desired}: ${ocupados} ${type === 'extra' ? 'miembro extra' : 'perfil'}${ocupados === 1 ? '' : 's'} sigue${ocupados === 1 ? '' : 'n'} ocupado${ocupados === 1 ? '' : 's'} — suspendelo primero`);
    }

    for (const slot of libres) {
      await db.put('slots', { ...slot, deletedAt: Date.now() }, true);
    }
  }

  if (sobra < 0) {
    const base = actuales.reduce((max, s) => Math.max(max, s.index), 0);
    const nuevos = [];
    for (let i = 1; i <= -sobra; i++) {
      nuevos.push({ id: uid(), subId: sub.id, type, index: base + i, createdAt: Date.now() });
    }
    await db.bulkPut('slots', nuevos, true);
  }
}

/** Edita el correo y la cantidad de puestos de una cuenta. */
export async function updateSub(id, { email, profiles, extras } = {}) {
  const cur = normalizeSub(await db.get('subs', id));
  if (!cur) throw new Error('esa cuenta ya no existe');

  const next = normalizeSub({
    ...cur,
    email: email !== undefined ? String(email).trim().slice(0, 120) : cur.email,
    profiles: profiles !== undefined ? Math.max(0, Math.min(10, Math.round(Number(profiles) || 0))) : cur.profiles,
    extras: extras !== undefined ? Math.max(0, Math.min(10, Math.round(Number(extras) || 0))) : cur.extras,
    updatedAt: Date.now()
  });

  if (!next.profiles && !next.extras) throw new Error('dejá al menos un puesto');

  const [slots, sales] = [await listSlots(id), await listSales()];

  await syncSlots(next, slots, 'profile', sales, next.profiles);
  await syncSlots(next, slots, 'extra', sales, next.extras);

  await db.put('subs', next, true);
  notify('subs');
  return next;
}

/**
 * Borra una cuenta: libera lo que estaba vendido (la venta queda en el
 * historial) y se lleva sus puestos.
 */
export async function deleteSub(id) {
  const sub = await db.get('subs', id);
  if (!sub) return;

  const slots = await listSlots(id);
  const sales = await listSales();

  for (const sale of sales) {
    if (sale.status !== 'active') continue;
    if (!slots.some((s) => s.id === sale.slotId)) continue;
    await releaseSale(sale.id);
  }

  for (const slot of slots) {
    await db.put('slots', { ...slot, deletedAt: Date.now() }, true);
  }
  await db.put('subs', { ...sub, deletedAt: Date.now() }, true);
  notify('subs');
}

export async function listSales() {
  return (await db.all('sales')).map(normalizeSale).filter((s) => s && !s.deletedAt);
}

/** La venta que hoy ocupa ese puesto (si hay). */
export function activeSaleOf(sales, slotId) {
  return (sales || []).find((s) => s.slotId === slotId && s.status === 'active') || null;
}

/** ¿Puedo alquilar este puesto? El que está liberado sí. */
export function isSlotFree(sales, slotId) {
  return !activeSaleOf(sales, slotId);
}

/** Días que faltan para el vencimiento (negativo = ya venció). */
export function daysToDue(sale, today = todayKey()) {
  if (!sale?.dueDate) return null;
  return Math.round((Date.parse(`${sale.dueDate}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000);
}

/**
 * Alquila un puesto. El vencimiento se calcula solo: inicio + meses.
 * Si el puesto está ocupado, no deja.
 */
export async function sellSlot({ slotId, client, clientPhone, months = 1, priceCents, currency, startDay } = {}) {
  const slot = normalizeSlot(await db.get('slots', slotId));
  if (!slot) throw new Error('ese puesto no existe');

  const sales = await listSales();
  if (!isSlotFree(sales, slotId)) throw new Error('ese puesto ya está ocupado');

  const sub = normalizeSub(await db.get('subs', slot.subId));
  const service = normalizeService(await db.get('services', sub?.serviceId));
  if (!service) throw new Error('falta el servicio');

  const name = String(client || '').trim().slice(0, 60);
  if (!name) throw new Error('poné el nombre del cliente');

  const m = Math.max(1, Math.round(Number(months) || 1));
  const start = startDay || todayKey();
  const price = Number.isFinite(Number(priceCents))
    ? Math.round(Number(priceCents))
    : (slot.type === 'extra' ? service.extraPrice : service.profilePrice);

  const sale = normalizeSale({
    id: uid(),
    slotId,
    subId: slot.subId,
    serviceId: service.id,
    client: name,
    clientPhone: String(clientPhone || '').trim().slice(0, 20),
    months: m,
    priceCents: price,
    currency: currency || service.currency,
    startDay: start,
    dueDate: addPeriod(start, m),
    paidAt: null,
    paidTxId: null,
    status: 'active',
    createdAt: Date.now(),
    updatedAt: Date.now(),
    deletedAt: null
  });

  await db.put('sales', sale, true);
  notify('subs');
  return sale;
}

/** Guarda o corrige el teléfono del cliente de una venta. */
export async function setSalePhone(id, phone) {
  const sale = normalizeSale(await db.get('sales', id));
  if (!sale) throw new Error('esa venta no existe');

  const next = { ...sale, clientPhone: String(phone || '').trim().slice(0, 20), updatedAt: Date.now() };
  await db.put('sales', next, true);
  notify('subs');
  return next;
}

/** Renueva desde el vencimiento (no desde hoy), para no regalar ni perder días. */
export async function renewSale(id, months = 1, { priceCents } = {}) {
  const sale = normalizeSale(await db.get('sales', id));
  if (!sale) throw new Error('esa venta no existe');

  const m = Math.max(1, Math.round(Number(months) || 1));
  const from = sale.dueDate || todayKey();
  const next = normalizeSale({
    ...sale,
    months: m,
    priceCents: Number.isFinite(Number(priceCents)) ? Math.round(Number(priceCents)) : sale.priceCents,
    startDay: from,
    dueDate: addPeriod(from, m),
    paidAt: null,
    paidTxId: null,
    status: 'active',
    renewedAt: Date.now(),
    updatedAt: Date.now()
  });

  await db.put('sales', next, true);
  notify('subs');
  return next;
}

/** Suspende: libera el puesto pero queda el historial. */
export async function releaseSale(id) {
  const sale = normalizeSale(await db.get('sales', id));
  if (!sale) return null;
  const next = { ...sale, status: 'released', releasedAt: Date.now(), updatedAt: Date.now() };
  await db.put('sales', next, true);
  notify('subs');
  return next;
}

/** Cobra la venta: registra el ingreso real en la cuenta elegida. */
export async function paySale(id, { accountId, day, rate, rateSource } = {}) {
  const sale = normalizeSale(await db.get('sales', id));
  if (!sale) throw new Error('esa venta no existe');
  if (sale.paidAt) throw new Error('esa venta ya está cobrada');

  const tx = await addTx({
    kind: 'income',
    amountCents: sale.priceCents,
    currency: sale.currency,
    rate,
    rateSource,
    categoryId: 'i-other',
    accountId,
    note: `${sale.client} · ${serviceNameShort(sale)}`,
    day: day || todayKey()
  });

  const next = {
    ...sale,
    paidAt: Date.now(),
    paidDay: day || todayKey(),
    paidTxId: tx.id,
    updatedAt: Date.now()
  };
  await db.put('sales', next, true);
  notify('subs');
  return { sale: next, tx };
}

function serviceNameShort(sale) {
  const s = normalizeService(state.services?.find((x) => x.id === sale.serviceId));
  return s?.name || 'Servicio';
}

/** El estado de una venta, ya resuelto para mostrar. */
export function saleStatus(sale, today = todayKey()) {
  if (!sale) return 'free';
  if (sale.status === 'released') return 'released';
  const d = daysToDue(sale, today);
  if (d === null) return 'active';
  if (d < 0) return 'overdue';
  if (d <= 2) return 'soon';
  return 'active';
}


/* ---------- Metas de ahorro ----------
 *
 * Una meta no es un gasto: juntar plata no la gasta. Se lleva aparte, con sus
 * aportes, y la app solo muestra cuánto falta. Así no ensucia los totales.
 */

export function normalizeGoal(g) {
  if (!g) return null;
  return {
    ...g,
    targetCents: Math.max(0, Math.round(Number(g.targetCents) || 0)),
    currency: g.currency === 'USD' ? 'USD' : 'VES',
    contributions: Array.isArray(g.contributions) ? g.contributions : []
  };
}

/** Lo que llevás ahorrado en esa meta. */
export function goalSavedCents(goal) {
  const g = normalizeGoal(goal);
  return (g?.contributions || []).reduce((a, c) => a + (Number(c.amountCents) || 0), 0);
}

/** Cuánto falta (nunca negativo). */
export function goalLeftCents(goal) {
  const g = normalizeGoal(goal);
  return Math.max(0, g.targetCents - goalSavedCents(g));
}

/** Progreso de 0 a 1. */
export function goalProgress(goal) {
  const g = normalizeGoal(goal);
  if (!g || !g.targetCents) return 0;
  return Math.min(1, goalSavedCents(g) / g.targetCents);
}

export async function listGoals() {
  const all = (await db.all('goals')).map(normalizeGoal).filter((g) => g && !g.deletedAt);
  return all.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}

export async function addGoal({ name, targetCents, currency = 'VES' } = {}) {
  const clean = String(name || '').trim().slice(0, 60);
  if (!clean) throw new Error('ponele un nombre a la meta');

  const target = Math.round(Number(targetCents) || 0);
  if (!(target > 0)) throw new Error('escribí cuánto querés juntar');

  const goal = normalizeGoal({
    id: uid(),
    name: clean,
    targetCents: target,
    currency,
    contributions: [],
    createdAt: Date.now(),
    deletedAt: null
  });

  await db.put('goals', goal, true);
  notify('goals');
  return goal;
}

/** Suma un aporte. No crea ningún movimiento: ahorrar no es gastar. */
export async function addToGoal(id, { amountCents, day } = {}) {
  const goal = normalizeGoal(await db.get('goals', id));
  if (!goal) throw new Error('esa meta no existe');

  const amount = Math.round(Number(amountCents) || 0);
  if (!(amount > 0)) throw new Error('escribí cuánto aportás');

  const next = {
    ...goal,
    contributions: [...goal.contributions, { id: uid(), amountCents: amount, day: day || todayKey(), at: Date.now() }],
    updatedAt: Date.now()
  };

  await db.put('goals', next, true);
  notify('goals');
  return next;
}

export async function deleteGoal(id) {
  const goal = normalizeGoal(await db.get('goals', id));
  if (!goal) return;
  await db.put('goals', { ...goal, deletedAt: Date.now() }, true);
  notify('goals');
}
onChange(() => notify('db'));
