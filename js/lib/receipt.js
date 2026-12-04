/* Lee el TOTAL de un recibo a partir del texto del OCR.
 *
 * Función pura: no toca el DOM ni el plugin. Los recibos venezolanos traen
 * SUBTOTAL, IVA, descuentos y artículos con cantidades, así que no sirve
 * "agarrar el número más grande": se busca la línea de TOTAL y se toma el
 * último monto de esa línea.
 */

import { parseAmountToCents } from './money.js';

const DIACRITICS = /[\u0300-\u036f]/g;
const norm = (s) => String(s || '')
  .toUpperCase()
  .normalize('NFD')
  .replace(DIACRITICS, '')
  .replace(/[ \t]+/g, ' ')
  .trim();

/** "1.234,56" · "1234,56" · "1,234.56" · "1.234" -> centésimas */
export function moneyFromToken(raw) {
  let s = String(raw || '').replace(/[^\d.,]/g, '').replace(/^[.,]+|[.,]+$/g, '');
  if (!s) return 0;

  // 1.234 o 1.234.567 (puntos de miles, sin decimales)
  if (/^\d{1,3}(\.\d{3})+$/.test(s)) {
    return Math.round(Number(s.replace(/\./g, '')) * 100);
  }
  // 1.234,56 (miles con punto, decimal con coma)
  if (/^\d{1,3}(\.\d{3})+(,\d{1,2})$/.test(s)) {
    return Math.round(Number(s.replace(/\./g, '').replace(',', '.')) * 100);
  }
  // 1,234.56 (formato inglés)
  if (/^\d{1,3}(,\d{3})+(\.\d{1,2})$/.test(s)) {
    return Math.round(Number(s.replace(/,/g, '')) * 100);
  }
  // 1234,56 / 1234.56 / 1234
  return parseAmountToCents(s);
}

/** Todos los montos de una línea, en orden. */
function moneyTokens(line) {
  const re = /\d{1,3}(?:[.,]\d{3})*(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?/g;
  return (line.match(re) || [])
    .map((t) => ({ raw: t, cents: moneyFromToken(t) }))
    .filter((t) => t.cents > 0);
}

const isTotalLine = (l) => /\bTOTAL\b/.test(l) && !/\bSUB\s*-?\s*TOTAL\b/.test(l);

/** La moneda la dice el símbolo o la palabra, no el formato del número. */
function detectCurrency(text) {
  const t = norm(text);
  if (/\bUSD\b|\bDOLAR/.test(t)) return 'USD';
  if (/\bREF\b|\bBS\b|\bBSS\b|\bBOLIVAR/.test(t)) return 'VES';
  if (/\$/.test(text)) return 'USD';
  return 'VES';
}

/** El nombre del comercio suele ser la primera línea con letras. */
function guessMerchant(lines) {
  for (const raw of lines) {
    const line = norm(raw);
    if (line.length < 3 || line.length > 40) continue;
    if (!/[A-Z]{3}/.test(line)) continue;
    if (/RIF|C\.?I\.?|TOTAL|FACTURA|RECIBO|TELEFONO|TELEFONO|DIRECCION/.test(line)) continue;
    return raw.trim();
  }
  return '';
}

/**
 * @param {string} text texto crudo del OCR
 * @returns {{amountCents:number, currency:'VES'|'USD', merchant:string, line:string}|null}
 */
export function parseReceipt(text) {
  if (!text || !String(text).trim()) return null;

  const rawLines = String(text).split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const lines = rawLines.map(norm);
  if (!lines.length) return null;

  // 1. Línea de TOTAL con al menos un monto. Se toma la última: los recibos
  //    ponen SUBTOTAL arriba y TOTAL abajo.
  let chosen = null;
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!isTotalLine(lines[i])) continue;
    const tokens = moneyTokens(lines[i]);
    if (!tokens.length) continue;
    chosen = { line: lines[i], token: tokens[tokens.length - 1] };
    break;
  }

  // 2. Sin línea de TOTAL: el monto más grande del recibo (mejor que nada).
  if (!chosen) {
    let best = null;
    for (const line of lines) {
      for (const t of moneyTokens(line)) {
        if (!best || t.cents > best.token.cents) best = { line, token: t };
      }
    }
    if (!best) return null;
    chosen = best;
  }

  const currency = detectCurrency(chosen.line) === 'USD' || /^\$/.test(chosen.token.raw)
    ? 'USD'
    : detectCurrency(String(text));

  return {
    amountCents: chosen.token.cents,
    currency,
    merchant: guessMerchant(rawLines),
    line: chosen.line
  };
}
