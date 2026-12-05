/* Lógica del teclado numérico propio, aislada para poder probarla.
   El estado es un string crudo tipo "1234,5" — no centavos — porque el usuario
   escribe como escribe: unidades y luego, si hace falta, la coma. */

import { parseAmountToCents } from './money.js';

const MAX_INT_DIGITS = 9;
const MAX_DEC_DIGITS = 2;

/** Aplica una tecla al string crudo y devuelve el nuevo string. */
export function appendKey(raw, key) {
  const cur = raw ?? '';

  if (key === 'clear') return '';
  if (key === 'back') return cur.slice(0, -1);

  if (key === ',') {
    if (!cur) return '0,';
    if (cur.includes(',')) return cur;
    return `${cur},`;
  }

  if (!/^\d$/.test(key)) return cur;

  if (cur.includes(',')) {
    const [int, dec = ''] = cur.split(',');
    if (dec.length >= MAX_DEC_DIGITS) return cur;
    return `${int},${dec}${key}`;
  }

  const normalized = cur.replace(/^0+(?=\d)/, '');
  if (normalized.replace(',', '').length >= MAX_INT_DIGITS) return cur;
  return (cur === '0' ? '' : cur) + key;
}

/** "1234,5" -> "1.234,5" (con coma final visible si el usuario la escribió). */
export function formatRaw(raw) {
  if (!raw) return '0';
  const [intPart, decPart] = String(raw).split(',');
  const n = Number((intPart || '0').replace(/^0+(?=\d)/, '')) || 0;
  let out = n.toLocaleString('es-VE', { maximumFractionDigits: 0 });
  if (String(raw).includes(',')) out += `,${(decPart ?? '').slice(0, MAX_DEC_DIGITS)}`;
  return out;
}

export function rawToCents(raw) {
  return parseAmountToCents(raw);
}

/** Centavos -> estado crudo inicial ("123456" -> "1234,56"). */
export function centsToRaw(cents) {
  const v = Math.abs(Math.round(Number(cents) || 0));
  const int = Math.floor(v / 100);
  const dec = v % 100;
  return dec === 0 ? String(int) : `${int},${String(dec).padStart(2, '0')}`;
}


/** Agrega un operador (+ - * /): no puede abrir la cuenta ni repetirse. */
export function appendOp(raw, op) {
  const cur = raw ?? '';
  if (!cur) return cur;
  const last = cur.slice(-1);
  if (last === '+' || last === '-' || last === '*' || last === '/') return cur.slice(0, -1) + op;
  return cur + (last === ',' ? '0' : '') + op;
}
