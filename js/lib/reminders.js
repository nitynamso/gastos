/* Recordatorios locales: el diario de las 21:00 y el aviso de deudas.
 *
 * Usa el plugin nativo de notificaciones locales, así que **solo funciona en el
 * APK**: en la web todo esto es no-op y no rompe nada.
 */

import { fmtMoney } from './money.js';
import { addDays } from './dates.js';
import { debtRemainingCents } from '../store.js';

const REMINDER_ID = 9001;
const WEEKLY_ID = 9002;
const CHANNEL_ID = 'recordatorios';
const DEBT_HOUR = 9;
/** Aviso de las pantallas: dos días antes y el mismo día, a las 10. */
const SALE_HOUR = 10;
/** Domingo 12:00. */
export const WEEKLY_WHEN = { weekday: 0, hour: 12 };

export const REMINDER_TIME = '21:00';

/** El objeto del plugin, si estamos dentro del APK. */
function plugin() {
  return globalThis.LocalNotifications
    || globalThis.cordova?.plugins?.notification?.local
    || null;
}

export function remindersAvailable() {
  return !!plugin();
}

/** Al arrancar, el plugin puede tardar en aparecer: se espera un poco. */
async function waitForPlugin(maxMs = 3000) {
  const start = Date.now();
  while (Date.now() - start < maxMs) {
    if (plugin()) return true;
    await new Promise((r) => setTimeout(r, 120));
  }
  return !!plugin();
}

/** "21:00" -> { hour: 21, minute: 0 } */
export function parseTime(hhmm) {
  const m = String(hhmm || '').match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const hour = Number(m[1]);
  const minute = Number(m[2]);
  if (hour > 23 || minute > 59) return null;
  return { hour, minute };
}

/** Disparador que se repite todos los días a esa hora. */
export function dailyTrigger(hhmm = REMINDER_TIME) {
  const t = parseTime(hhmm);
  if (!t) return null;
  return { every: { hour: t.hour, minute: t.minute } };
}

/**
 * Programa (o reprograma) el recordatorio. Es idempotente: primero cancela el
 * anterior, así llamarlo en cada arranque no duplica nada.
 */
export async function enableDailyReminder(time = REMINDER_TIME) {
  const p = plugin();
  if (!p) return { ok: false, reason: 'unsupported' };

  const trigger = dailyTrigger(time);
  if (!trigger) return { ok: false, reason: 'bad-time' };

  try {
    // Android 13+: pide permiso. Si ya está dado, no muestra diálogo.
    if (typeof p.requestPermission === 'function') await p.requestPermission();

    try { await p.cancel(REMINDER_ID); } catch (_) { /* no existía */ }

    await p.schedule({
      id: REMINDER_ID,
      title: 'Cuánto',
      text: '¿Registraste lo de hoy?',
      trigger,
      androidChannelId: CHANNEL_ID,
      foreground: false,
      launch: true,
      autoClear: true,
      // Al tocarla, la app abre el registro (ver main.js).
      data: { action: 'add' }
    });

    return { ok: true, time };
  } catch (err) {
    return { ok: false, reason: String(err?.message || err) };
  }
}

export async function disableDailyReminder() {
  const p = plugin();
  if (!p) return { ok: true, enabled: false };
  try {
    await p.cancel(REMINDER_ID);
    return { ok: true, enabled: false };
  } catch (err) {
    return { ok: false, reason: String(err?.message || err) };
  }
}

/* ---------- Resumen semanal ---------- */

/**
 * Próximo domingo a las 12:00 (hora local). Si ya pasó, el de la semana que
 * viene. Es un aviso de una sola vez: se reprograma en cada sync con los
 * números frescos, así nunca muestra montos viejos.
 */
export function nextWeeklyWhen(now = new Date(), { weekday = 0, hour = 12 } = {}) {
  const when = new Date(now.getTime());
  when.setHours(hour, 0, 0, 0);

  let delta = (weekday - when.getDay() + 7) % 7;
  if (delta === 0 && when.getTime() <= now.getTime()) delta = 7;

  when.setDate(when.getDate() + delta);
  return when;
}

async function scheduleWeekly(p, weekly) {
  if (!weekly?.text) return 0;

  const when = weekly.when instanceof Date ? weekly.when : nextWeeklyWhen();
  if (when.getTime() <= Date.now()) return 0;

  await p.schedule({
    id: WEEKLY_ID,
    title: weekly.title || 'Tu semana',
    text: weekly.text,
    trigger: { at: when },
    androidChannelId: CHANNEL_ID,
    foreground: false,
    launch: true,
    autoClear: true,
    data: { action: 'analytics' }
  });
  return 1;
}

/* ---------- Aviso de deudas ---------- */
/** Fecha local (no UTC): el teléfono ya está en la zona del usuario. */
function atLocal(dateKey, hour) {
  const [y, m, d] = String(dateKey).split('-').map(Number);
  if (!y || !m || !d) return null;
  return new Date(y, m - 1, d, hour, 0, 0, 0);
}

/** Id numérico estable a partir del uuid de la deuda (el plugin exige número). */
export function debtReminderId(debtId) {
  let h = 0;
  const s = String(debtId || '');
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return 100000 + (Math.abs(h) % 800000);
}

/** Cuándo avisar: el día anterior a las 9:00. Devuelve null si ya pasó. */
export function debtReminderWhen(dueDate, now = Date.now()) {
  if (!dueDate) return null;
  const when = atLocal(addDays(dueDate, -1), DEBT_HOUR);
  if (!when || when.getTime() <= now) return null;
  return when;
}

async function scheduleDebts(p, debts) {
  let count = 0;
  for (const debt of debts || []) {
    if (!debt || debt.deletedAt || debt.paidAt) continue;

    const saldo = debtRemainingCents(debt);
    if (!(saldo > 0)) continue;

    const when = debtReminderWhen(debt.dueDate);
    if (!when) continue;

    await p.schedule({
      id: debtReminderId(debt.id),
      title: debt.dir === 'owed' ? 'Te pagan mañana' : 'Vence mañana',
      text: `${debt.what} · faltan ${fmtMoney(saldo, debt.currency)}`,
      trigger: { at: when },
      androidChannelId: CHANNEL_ID,
      foreground: false,
      launch: true,
      autoClear: true,
      data: { action: 'debts' }
    });
    count++;
  }
  return count;
}

/**
 * Deja TODAS las notificaciones como dicen los ajustes y las deudas de ahora.
 *
 * Se cancelan todas y se reprograman: es la forma simple de que no queden
 * avisos viejos de deudas ya pagadas o con otra fecha. Se llama al arrancar, al
 * volver del segundo plano y cada vez que cambian los ajustes o las deudas.
 */
export async function syncAllReminders(settings, debts = [], weekly = null, sales = []) {
  if (!remindersAvailable()) {
    // En la web no hay plugin y no tiene sentido esperar.
    if (!globalThis.cordova) return { ok: false, reason: 'unsupported' };
    await waitForPlugin();
  }

  const p = plugin();
  if (!p) return { ok: false, reason: 'unsupported' };

  try {
    if (typeof p.cancelAll === 'function') await p.cancelAll();

    let count = 0;
    if (settings?.reminderEnabled) {
      const res = await enableDailyReminder(settings.reminderTime || REMINDER_TIME);
      if (res.ok) count++;
    }
    if (settings?.debtRemindersEnabled !== false) {
      count += await scheduleDebts(p, debts);
    }
    if (settings?.saleRemindersEnabled !== false) {
      count += await scheduleSales(p, sales);
    }
    if (settings?.weeklySummaryEnabled !== false) {
      count += await scheduleWeekly(p, weekly);
    }

    return { ok: true, count };
  } catch (err) {
    return { ok: false, reason: String(err?.message || err) };
  }
}


/* ---------- Aviso de las pantallas que vendo ---------- */

/** Cuándo avisar de una venta: dos días antes (o hoy si ya pasó ese día). */
export function saleReminderWhen(dueDate, now = Date.now()) {
  if (!dueDate) return null;

  const dosAntes = atLocal(addDays(dueDate, -2), SALE_HOUR);
  if (dosAntes && dosAntes.getTime() > now) return { when: dosAntes, tipo: 'pronto' };

  const mismoDia = atLocal(dueDate, SALE_HOUR);
  if (mismoDia && mismoDia.getTime() > now) return { when: mismoDia, tipo: 'hoy' };

  return null;
}

/** Id numérico estable para una venta (rango aparte del de las deudas). */
export function saleReminderId(saleId) {
  let h = 0;
  const s = String(saleId || '');
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return 900000 + (Math.abs(h) % 99999);
}

async function scheduleSales(p, sales) {
  let count = 0;

  for (const sale of sales || []) {
    const aviso = saleReminderWhen(sale?.dueDate);
    if (!aviso) continue;

    const quien = sale.cliente || 'Cliente';
    const que = sale.servicio ? ` · ${sale.servicio}` : '';
    const plata = sale.precio || '';

    await p.schedule({
      id: saleReminderId(sale.id),
      title: aviso.tipo === 'hoy' ? 'Vence hoy' : 'Vence en 2 días',
      text: `${quien}${que}${plata ? ` · ${plata}` : ''}`,
      trigger: { at: aviso.when },
      androidChannelId: CHANNEL_ID,
      foreground: false,
      launch: true,
      autoClear: true,
      data: { action: 'services' }
    });
    count++;
  }

  return count;
}
/** Compatibilidad: solo el diario. */
export async function syncReminder(settings) {
  return syncAllReminders(settings, []);
}

/**
 * Tocar la notificación abre la hoja de registro.
 * @param {(action: string) => void} onAction
 */
export function onReminderTap(onAction) {
  const attach = () => {
    const p = plugin();
    if (!p || typeof p.on !== 'function') return false;
    p.on('click', (notification) => {
      const action = notification?.data?.action;
      if (action) onAction(action);
    });
    return true;
  };

  if (attach()) return;

  // Igual que arriba: puede no estar listo en el primer arranque.
  let tries = 0;
  const timer = setInterval(() => {
    tries++;
    if (attach() || tries > 25) clearInterval(timer);
  }, 120);
}
