/* Fechas: todo se razona en la zona horaria local del usuario
   (por defecto America/Caracas, UTC-4 sin horario de verano).
   Las claves son strings 'YYYY-MM-DD' ordenables lexicográficamente. */

export const TZ = 'America/Caracas';

const keyFmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit'
});

export function keyOf(date = new Date(), tz = TZ) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(date);
  const get = (t) => parts.find((p) => p.type === t)?.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export function todayKey(tz = TZ) {
  return keyOf(new Date(), tz);
}

/** Clave -> Date a medianoche UTC (solo para aritmética de calendario). */
export function utcOf(key) {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

export function keyFromUtc(date) {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
}

export function addDays(key, n) {
  const d = utcOf(key);
  d.setUTCDate(d.getUTCDate() + n);
  return keyFromUtc(d);
}

export function addMonths(key, n) {
  const d = utcOf(key);
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + n);
  return keyFromUtc(d).slice(0, 7) + '-01';
}

export function diffDays(a, b) {
  return Math.round((utcOf(a) - utcOf(b)) / 86400000);
}

/**
 * Suma meses manteniendo el día: para vencimientos de suscripciones.
 * Si el mes destino no tiene ese día (31 de enero + 1 mes), usa el último.
 */
export function addPeriod(key, months) {
  const d = utcOf(key);
  const day = d.getUTCDate();
  const first = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + Number(months || 0), 1));
  const lastDay = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  first.setUTCDate(Math.min(day, lastDay));
  return keyFromUtc(first);
}
export const monthKeyOf = (key) => key.slice(0, 7);
export const yearKeyOf = (key) => key.slice(0, 4);
export const dayNum = (key) => Number(key.slice(8, 10));

export function daysInMonth(monthKey) {
  const [y, m] = monthKey.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export function eachDay(startKey, endKey) {
  const out = [];
  let k = startKey;
  let guard = 0;
  while (k <= endKey && guard++ < 4000) {
    out.push(k);
    k = addDays(k, 1);
  }
  return out;
}

/** Lunes como inicio de semana. */
export function startOfWeek(key) {
  const d = utcOf(key);
  const dow = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - dow);
  return keyFromUtc(d);
}

export function monthRange(monthKey) {
  const [y, m] = monthKey.split('-').map(Number);
  const start = `${y}-${String(m).padStart(2, '0')}-01`;
  const end = `${y}-${String(m).padStart(2, '0')}-${String(daysInMonth(monthKey)).padStart(2, '0')}`;
  return [start, end];
}

export function yearRange(year) {
  return [`${year}-01-01`, `${year}-12-31`];
}

/* ---------- Formato humano (es-VE) ---------- */

const MESES = ['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'];
const MESES_SHORT = ['ene','feb','mar','abr','may','jun','jul','ago','sep','oct','nov','dic'];
const DIAS = ['domingo','lunes','martes','miércoles','jueves','viernes','sábado'];
const DIAS_SHORT = ['dom','lun','mar','mié','jue','vie','sáb'];

export function monthName(monthKey, short = false) {
  const m = Number(monthKey.slice(5, 7)) - 1;
  const y = monthKey.slice(0, 4);
  return `${(short ? MESES_SHORT : MESES)[m]} ${y}`;
}

export function monthLabelOnly(monthKey, short = false) {
  const m = Number(monthKey.slice(5, 7)) - 1;
  return (short ? MESES_SHORT : MESES)[m];
}

export function weekdayOf(key, short = false) {
  return (short ? DIAS_SHORT : DIAS)[utcOf(key).getUTCDay()];
}

export function weekdayIndex(key) {
  return utcOf(key).getUTCDay();
}

export function fmtLong(key) {
  const d = utcOf(key);
  return `${d.getUTCDate()} ${MESES_SHORT[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

export function fmtDayMonth(key) {
  const d = utcOf(key);
  return `${d.getUTCDate()} ${MESES_SHORT[d.getUTCMonth()]}`;
}

/** "Hoy", "Ayer" o "3 dic". */
export function relativeDay(key, tz = TZ) {
  const t = todayKey(tz);
  if (key === t) return 'Hoy';
  if (key === addDays(t, -1)) return 'Ayer';
  if (key === addDays(t, -2)) return 'Anteayer';
  return fmtDayMonth(key);
}

/** "Vence en 3 días" / "Venció hace 2 días" (para vencimientos). */
export function dueLabel(key, tz = TZ) {
  const n = diffDays(key, todayKey(tz));
  if (n === 0) return 'Vence hoy';
  if (n === 1) return 'Vence mañana';
  if (n > 0) return `Vence en ${n} días`;
  if (n === -1) return 'Venció ayer';
  return `Venció hace ${Math.abs(n)} días`;
}

export function relativeDayLong(key, tz = TZ) {
  const t = todayKey(tz);
  if (key === t) return 'Hoy';
  if (key === addDays(t, -1)) return 'Ayer';
  return `${weekdayOf(key)}, ${fmtDayMonth(key)}`;
}

/** Periodo anterior comparable de un rango. */
export function previousRange(startKey, endKey) {
  const len = diffDays(endKey, startKey) + 1;
  const prevEnd = addDays(startKey, -1);
  const prevStart = addDays(prevEnd, -(len - 1));
  return [prevStart, prevEnd];
}

export function nowTimeLabel() {
  return new Intl.DateTimeFormat('es-VE', {
    timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false
  }).format(new Date());
}
