/* Cuentas escritas con el teclado: "5 + 3", "1000b + 5d", "120*2".
 *
 * El estado del registro sigue siendo un string (`draft.raw`), pero ahora puede
 * tener operadores. Un número puede llevar sufijo de moneda para mezclar:
 *
 *   b  → bolívares
 *   d  → dólares
 *   sin sufijo → la moneda que esté elegida en ese momento
 *
 * Al resolver, todo se convierte a la moneda del resultado con la tasa del día.
 * Se respeta la precedencia normal (× y ÷ antes que + y −).
 */

import { rawToCents } from './input.js';

const OPS = new Set(['+', '-', '*', '/']);
const SIMBOLO = { '+': '+', '-': '−', '*': '×', '/': '÷' };

/** Convierte centavos entre monedas con la tasa del día (Bs por dólar). */
export function convertir(centavos, desde, hasta, rate) {
  if (desde === hasta) return centavos;
  if (!(rate > 0)) return NaN;
  return desde === 'VES' ? centavos / rate : centavos * rate;
}

/**
 * "1000b+5" -> [{k:'num',raw:'1000',cur:'VES'},{k:'op',op:'+'},{k:'num',raw:'5',cur:'USD'}]
 */
export function tokenize(raw, monedaBase = 'VES') {
  const s = String(raw ?? '').replace(/\s+/g, '');
  const tokens = [];
  let i = 0;

  while (i < s.length) {
    const c = s[i];

    if (OPS.has(c)) {
      // Un operador no puede abrir la cuenta ni repetirse.
      if (tokens.length && tokens[tokens.length - 1].k === 'num') {
        tokens.push({ k: 'op', op: c });
      }
      i++;
      continue;
    }

    let num = '';
    while (i < s.length && /[0-9.,]/.test(s[i])) { num += s[i]; i++; }

    let cur = monedaBase;
    if (s[i] === 'b') { cur = 'VES'; i++; }
    else if (s[i] === 'd') { cur = 'USD'; i++; }

    if (num) tokens.push({ k: 'num', raw: num, cur });
    else i++; // carácter inesperado: se salta, nunca se cuelga
  }

  return tokens;
}

/** "1000b+5d" -> "1.000 Bs + 5 $" para mostrar arriba del resultado. */
export function formatExpr(tokens, monedaBase = 'VES') {
  // Si la cuenta mezcla monedas, cada número lleva la suya; si no, se omite.
  const monedas = new Set(tokens.filter((t) => t.k === 'num').map((t) => t.cur));
  const mezcla = monedas.size > 1;

  const partes = [];
  for (const t of tokens) {
    if (t.k === 'op') { partes.push(SIMBOLO[t.op]); continue; }
    const sufijo = t.cur === 'VES' ? ' Bs' : ' $';
    partes.push(t.raw + (mezcla || t.cur !== monedaBase ? sufijo : ''));
  }
  return partes.join(' ');
}

/**
 * Resuelve la expresión.
 * @returns {{ok:boolean, cents?:number, error?:string, vacia?:boolean}}
 */
export function evaluate(raw, { rate = 0, target = 'VES', base = 'VES' } = {}) {
  const tokens = Array.isArray(raw) ? raw : tokenize(raw, base);
  if (!tokens.length) return { ok: true, cents: 0, vacia: true };

  const numeros = tokens.filter((t) => t.k === 'num');
  const monedas = new Set(numeros.map((t) => t.cur));
  if (monedas.size > 1 && !(rate > 0)) return { ok: false, error: 'sin tasa' };

  // 1. Todo a centavos en la moneda del resultado.
  const plano = [];
  for (const t of tokens) {
    if (t.k === 'op') { plano.push(t.op); continue; }
    const cents = convertir(rawToCents(t.raw), t.cur, target, rate);
    if (!Number.isFinite(cents)) return { ok: false, error: 'sin tasa' };
    plano.push(cents);
  }

  // 2. × y ÷ primero. El segundo número es un multiplicador ("5 $ × 3"), no
  //    una cantidad de dinero: se usa su valor, no sus centavos.
  const reducido = [];
  for (let i = 0; i < plano.length; i++) {
    const v = plano[i];
    if (v === '*' || v === '/') {
      const izq = reducido.pop();
      const der = plano[++i];
      const factor = (der ?? 0) / 100;
      if (v === '/' && !factor) return { ok: false, error: 'división por cero' };
      reducido.push(v === '*' ? izq * factor : izq / factor);
    } else {
      reducido.push(v);
    }
  }

  // 3. Después + y −.
  let total = reducido[0] ?? 0;
  for (let i = 1; i < reducido.length; i += 2) {
    const op = reducido[i];
    const v = reducido[i + 1] ?? 0;
    total = op === '-' ? total - v : total + v;
  }

  if (!Number.isFinite(total)) return { ok: false, error: 'división por cero' };
  if (total < 0) return { ok: false, error: 'queda negativo' };

  return { ok: true, cents: Math.round(total) };
}

/** ¿La expresión tiene operadores? (para mostrar la cuenta arriba). */
export function hasOperator(raw) {
  return tokenize(raw).some((t) => t.k === 'op');
}
