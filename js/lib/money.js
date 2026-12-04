/* Dinero en centavos. Nunca se hace aritmética con floats de Bs/$:
   todo se guarda y se opera como entero de centésimas. */

export const VES = 'VES';
export const USD = 'USD';

/** Convierte un texto tipo "1.234,56" o "1234.56" a centavos. */
export function parseAmountToCents(raw) {
  if (raw == null) return 0;
  let s = String(raw).trim().replace(/\s/g, '');
  if (!s) return 0;
  // Formato venezolano: punto de miles, coma decimal.
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  s = s.replace(/[^0-9.\-]/g, '');
  const n = Number(s);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100);
}

/** Centavos -> "1234,56" (sin separador de miles). */
export function centsToPlain(cents) {
  const neg = cents < 0;
  const v = Math.abs(Math.round(cents));
  const s = `${Math.floor(v / 100)},${String(v % 100).padStart(2, '0')}`;
  return neg ? `-${s}` : s;
}

/** Centavos -> string con separador de miles venezolano: "1.234,56". */
export function centsToDisplay(cents, decimals = 2) {
  const neg = cents < 0;
  const v = Math.abs(Math.round(cents));
  const int = Math.floor(v / 100);
  const dec = v % 100;
  const intStr = int.toLocaleString('es-VE', { maximumFractionDigits: 0 });
  const out = decimals === 0 ? intStr : `${intStr},${String(dec).padStart(2, '0')}`;
  return neg ? `-${out}` : out;
}

export function fmtVes(cents, { symbol = 'Bs', decimals = 2 } = {}) {
  const neg = cents < 0;
  const body = centsToDisplay(Math.abs(cents), decimals);
  return `${neg ? '-' : ''}${symbol} ${body}`;
}

export function fmtUsd(cents, { decimals = 2 } = {}) {
  return fmtVes(cents, { symbol: '$', decimals });
}

export function fmtMoney(cents, currency, opts = {}) {
  return currency === USD ? fmtUsd(cents, opts) : fmtVes(cents, opts);
}

/** Compacto para gráficas: 1,2 M · 340 mil · 45 */
export function fmtCompact(cents, currency) {
  const sym = currency === USD ? '$' : 'Bs';
  const v = Math.abs(cents) / 100;
  const sign = cents < 0 ? '-' : '';
  let out;
  // Hasta 999.999 Bs se dice "mil": "Bs 0,1 M" no le dice nada a nadie.
  if (v >= 1_000_000_000) out = `${trim(v / 1_000_000_000)} millardos`;
  else if (v >= 1_000_000) out = `${trim(v / 1_000_000)} M`;
  else if (v >= 10_000) out = `${Math.round(v / 1000)} mil`;
  else if (v >= 1000) out = `${trim(v / 1000)} mil`;
  else out = String(Math.round(v));
  return `${sign}${sym} ${out}`;
}

function trim(n) {
  const fixed = n >= 100 ? n.toFixed(0) : n >= 10 ? n.toFixed(1) : n.toFixed(1);
  return fixed.replace(/\.0$/, '');
}

/** Formatea una tasa (número plano, no centavos) al estilo venezolano. */
export function fmtRate(n, decimals = 2) {
  const v = Number(n);
  if (!Number.isFinite(v) || v <= 0) return '—';
  return v.toLocaleString('es-VE', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals
  });
}

/** Valor de tasa listo para un <input> editable (coma decimal, sin ceros de relleno). */
export function fmtRateInput(n) {
  const v = Number(n);
  if (!Number.isFinite(v) || v <= 0) return '';
  let s = v.toFixed(4).replace(/0+$/, '').replace(/\.$/, '');
  return s.replace('.', ',');
}

/** División entera redondeada, estable para negativos. */export function divRound(a, b) {
  if (!b) return 0;
  const r = a / b;
  return r < 0 ? -Math.round(-r) : Math.round(r);
}

/** Convierte centavos de la moneda origen a la moneda destino con una tasa
 *  expresada como "unidades de VES por 1 USD". */
export function convert(cents, from, to, rate) {
  if (!rate || !Number.isFinite(rate) || rate <= 0) return 0;
  if (from === to) return cents;
  if (from === USD && to === VES) return Math.round(cents * rate);
  if (from === VES && to === USD) return divRound(cents * 100, Math.round(rate * 100));
  return cents;
}

/** Mitad "humana" del dinero: lo que se muestra con 0 decimales cuando es
 *  enorme (Bs suele perder los céntimos). */
export function smartDecimals(cents) {
  return Math.abs(cents) >= 10_000_000 ? 0 : 2;
}
