/* Pruebas de la lógica pura (sin DOM, sin red).
   Ejecutar:  node --test tests/ */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  parseAmountToCents, centsToDisplay, fmtVes, fmtUsd, fmtCompact, fmtRate,
  fmtRateInput, convert, divRound
} from '../js/lib/money.js';

import {
  keyOf, todayKey, addDays, addMonths, eachDay, daysInMonth, monthRange,
  weekdayOf, diffDays, startOfWeek, previousRange, monthKeyOf
} from '../js/lib/dates.js';

import { parseRate, collectRates } from '../functions/api/_core.js';
import { barChart, donut, heatmap } from '../js/charts.js';
import { appendKey, formatRaw, rawToCents, centsToRaw } from '../js/lib/input.js';

/* ---------- Teclado numérico ---------- */

test('escribir 5 da 5,00 y no 0,05', () => {
  let raw = '';
  raw = appendKey(raw, '5');
  assert.equal(raw, '5');
  assert.equal(formatRaw(raw), '5');
  assert.equal(rawToCents(raw), 500);
});

test('la coma decimal funciona como se espera', () => {
  let raw = '';
  for (const k of ['1', '2', '3', '4', ',', '5', '6']) raw = appendKey(raw, k);
  assert.equal(raw, '1234,56');
  assert.equal(formatRaw(raw), '1.234,56');
  assert.equal(rawToCents(raw), 123456);
});

test('no acepta más de dos decimales ni una segunda coma', () => {
  let raw = '9,99';
  raw = appendKey(raw, '9');
  assert.equal(raw, '9,99');
  raw = appendKey(raw, ',');
  assert.equal(raw, '9,99');
});

test('la coma al inicio produce 0,', () => {
  assert.equal(appendKey('', ','), '0,');
  assert.equal(formatRaw('0,'), '0,');
  assert.equal(rawToCents('0,'), 0);
});

test('borrar y limpiar', () => {
  assert.equal(appendKey('123', 'back'), '12');
  assert.equal(appendKey('', 'back'), '');
  assert.equal(appendKey('123', 'clear'), '');
});

test('ceros a la izquierda no se acumulan', () => {
  assert.equal(appendKey('0', '0'), '0');
  assert.equal(appendKey('0', '7'), '7');
});

test('ida y vuelta desde centavos', () => {
  assert.equal(centsToRaw(123456), '1234,56');
  assert.equal(centsToRaw(500000), '5000');
  assert.equal(centsToRaw(5), '0,05');
  assert.equal(rawToCents(centsToRaw(98765)), 98765);
});

/* ---------- Dinero ---------- */

test('parsea montos con formato venezolano', () => {
  assert.equal(parseAmountToCents('1.234,56'), 123456);
  assert.equal(parseAmountToCents('0,05'), 5);
  assert.equal(parseAmountToCents('1234.56'), 123456);
  assert.equal(parseAmountToCents(''), 0);
  assert.equal(parseAmountToCents('abc'), 0);
});

test('formatea sin perder céntimos', () => {
  assert.equal(centsToDisplay(123456), '1.234,56');
  assert.equal(centsToDisplay(5), '0,05');
  assert.equal(centsToDisplay(-123456), '-1.234,56');
  assert.equal(fmtVes(123456), 'Bs 1.234,56');
  assert.equal(fmtUsd(123456), '$ 1.234,56');
});

test('convierte Bs <-> USD con la tasa congelada', () => {
  const rate = 934.2954;
  const usd = convert(123456, 'VES', 'USD', rate); // 1.234,56 Bs
  assert.equal(usd, 132); // 1,32 $
  const back = convert(usd, 'USD', 'VES', rate);
  assert.ok(Math.abs(back - 123456) <= 1000, `ida y vuelta razonable, fue ${back}`);
});

test('división entera redondeada', () => {
  assert.equal(divRound(10, 4), 3);
  assert.equal(divRound(-10, 4), -3);
  assert.equal(divRound(5, 0), 0);
});

test('compactos para gráficas', () => {
  assert.match(fmtCompact(150000000, 'VES'), /M/);
  assert.match(fmtCompact(5000000, 'VES'), /mil/);
  assert.equal(fmtCompact(4500, 'VES'), 'Bs 45');
});

test('tasas con coma o punto decimal', () => {
  assert.equal(fmtRate(934.2954), '934,30');
  assert.equal(fmtRateInput(934.2954), '934,2954');
  assert.equal(fmtRateInput(1078.1), '1078,1');
  assert.equal(fmtRateInput(0), '');
});

/* ---------- Fechas / zona horaria ---------- */

test('un gasto de las 11 pm cae en el día correcto en Caracas', () => {
  // 2026-12-04T03:30:00Z == 2026-12-03 23:30 en Caracas (UTC-4)
  const d = new Date('2026-12-04T03:30:00Z');
  assert.equal(keyOf(d), '2026-12-03');
});

test('la madrugada UTC sigue siendo el día anterior en Caracas', () => {
  const d = new Date('2026-12-03T02:00:00Z'); // 22:00 del 2 dic
  assert.equal(keyOf(d), '2026-12-02');
});

test('aritmética de calendario', () => {
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2026-03-01', -1), '2026-02-28');
  assert.equal(addDays('2028-03-01', -1), '2028-02-29'); // bisiesto
  assert.equal(addMonths('2026-01-31', 1), '2026-02-01');
  assert.equal(addMonths('2026-01-15', -1), '2025-12-01');
  assert.equal(eachDay('2026-12-01', '2026-12-04').length, 4);
  assert.equal(daysInMonth('2026-02'), 28);
  assert.equal(daysInMonth('2028-02'), 29);
  assert.equal(diffDays('2026-12-10', '2026-12-01'), 9);
});

test('rangos y semana', () => {
  assert.deepEqual(monthRange('2026-02'), ['2026-02-01', '2026-02-28']);
  assert.equal(startOfWeek('2026-12-03'), '2026-11-30'); // jueves -> lunes
  assert.equal(startOfWeek('2026-12-06'), '2026-11-30'); // domingo -> lunes anterior
  assert.equal(monthKeyOf('2026-12-03'), '2026-12');
  assert.deepEqual(previousRange('2026-12-01', '2026-12-10'), ['2026-11-21', '2026-11-30']);
});

test('día de la semana en español', () => {
  assert.equal(weekdayOf('2026-12-03'), 'jueves');
  assert.equal(weekdayOf('2026-12-06', true), 'dom');
});

/* ---------- Tasas ---------- */

test('parsea precios de BCV y Binance', () => {
  assert.equal(parseRate('36.584,20'), 36584.2);
  assert.equal(parseRate('934,2954'), 934.2954);
  assert.equal(parseRate('1.078,10'), 1078.1);
  assert.equal(parseRate('1078.10'), 1078.1);
  assert.equal(parseRate('Bs. 934,30'), 934.3);
  assert.equal(parseRate('abc'), 0);
  assert.equal(parseRate(''), 0);
});

test('collectRates nunca lanza y siempre devuelve una forma válida', async () => {
  const payload = await collectRates({ date: '2026-12-03' });
  assert.equal(typeof payload, 'object');
  assert.ok('bcv' in payload && 'binance' in payload);
  assert.equal(typeof payload.degraded, 'boolean');
  assert.equal(typeof payload.date, 'string');
});

/* ---------- Gráficas ---------- */

test('las barras producen SVG con un rect por punto', () => {
  const svg = barChart([
    { label: '1', value: 1000 }, { label: '2', value: 5000 }, { label: '3', value: 0 }
  ], { currency: 'VES' });
  assert.match(svg, /<svg/);
  assert.equal((svg.match(/<rect/g) || []).length, 3);
});

test('el donut dibuja un anillo por porción', () => {
  const svg = donut([
    { value: 60, color: '#f00', label: 'A' },
    { value: 40, color: '#0f0', label: 'B' }
  ], { centerTop: 'Total', centerBottom: 'Bs 100' });
  assert.equal((svg.match(/<circle/g) || []).length, 3); // fondo + 2 porciones
  assert.match(svg, /Bs 100/);
});

test('el mapa de calor rellena semanas completas', () => {
  const days = eachDay('2026-11-01', '2026-11-30').map((d) => ({ day: d, value: 100 }));
  const html = heatmap(days);
  const cells = (html.match(/heat-cell/g) || []).length;
  assert.ok(cells >= 35 && cells <= 42, `celdas: ${cells}`);
});
