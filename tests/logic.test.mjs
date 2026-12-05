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

import { parseQuickEntry, parseQuickBatch, suggestCategories, lastWord } from '../js/lib/quick.js';
import { computeFrequent } from '../js/lib/frequent.js';
import { parseTime, dailyTrigger, remindersAvailable, debtReminderWhen, debtReminderId, nextWeeklyWhen } from '../js/lib/reminders.js';
import { weeklyMessage } from '../js/lib/weekly.js';
import { parseReceipt, moneyFromToken } from '../js/lib/receipt.js';
import { maskKey, normalizeAiReceipt } from '../js/lib/ai.js';
import { keyOf as learnKey, findRule, learnFromDiff, mergeRules } from '../js/lib/learn.js';
import { PRESETS, paletteFor, hslToRgb, hexToRgb, contrast, inkFor } from '../js/lib/palette.js';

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

test('parsea precios de BCV y del paralelo', () => {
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

/* ---------- Entrada rápida por texto ---------- */

const HOY = '2026-12-03'; // un jueves
const q = (txt) => parseQuickEntry(txt, { today: HOY });

test('entiende atajos de monto: k, mil y millones', () => {
  assert.equal(q('35k').amountCents, 3_500_000);        // Bs 35.000
  assert.equal(q('35 mil').amountCents, 3_500_000);
  assert.equal(q('1,5k').amountCents, 150_000);         // Bs 1.500
  assert.equal(q('2m').amountCents, 200_000_000);       // Bs 2.000.000
  assert.equal(q('1,5 millones').amountCents, 150_000_000);
});

test('distingue miles de decimales', () => {
  assert.equal(q('1.234').amountCents, 123_400);        // mil doscientos treinta y cuatro
  assert.equal(q('1.234,56').amountCents, 123_456);
  assert.equal(q('1234,56').amountCents, 123_456);
  assert.equal(q('1234').amountCents, 123_400);
});

test('detecta la moneda', () => {
  assert.equal(q('20$').currency, 'USD');
  assert.equal(q('$20').currency, 'USD');
  assert.equal(q('20 usd').currency, 'USD');
  assert.equal(q('20 dolares').currency, 'USD');
  assert.equal(q('200 bs').currency, 'VES');
  assert.equal(q('200 bolivares').currency, 'VES');
  assert.equal(q('200').currency, null);               // se usa la del formulario
});

test('detecta fecha relativa y por nombre de día', () => {
  assert.equal(q('35k hoy').day, '2026-12-03');
  assert.equal(q('35k ayer').day, '2026-12-02');
  assert.equal(q('35k anteayer').day, '2026-12-01');
  assert.equal(q('35k el martes').day, '2026-12-01');  // el martes más reciente
  assert.equal(q('35k 3 dic').day, '2026-12-03');
  assert.equal(q('35k 28 nov').day, '2026-11-28');
});

test('adivina la categoría y deja limpio el resto', () => {
  assert.equal(q('35k mercado ayer').categoryId, 'c-market');
  assert.equal(q('35k mercado ayer').note, '');

  assert.equal(q('20$ cena').categoryId, 'c-food');
  assert.equal(q('1,5m alquiler').categoryId, 'c-home');
  assert.equal(q('35000 pasaje').categoryId, 'c-transport');
  assert.equal(q('1.234,56 farmacia').categoryId, 'c-health');
  assert.equal(q('15000 luz').categoryId, 'c-services');
});

test('lo que no reconoce queda como nota, sin perder nada', () => {
  const r = q('12000 taxi al trabajo de mi mama');
  assert.equal(r.amountCents, 1_200_000);
  assert.equal(r.categoryId, 'c-transport');
  assert.match(r.note, /al trabajo de mi mama/);
});

test('detecta si es ingreso por la palabra', () => {
  assert.equal(q('sueldo 45000').kind, 'income');
  assert.equal(q('sueldo 45000').categoryId, 'i-salary');
  assert.equal(q('pague 120 de luz').kind, 'expense');
  assert.equal(q('pague 120 de luz').categoryId, 'c-services');
});

test('texto vacío o basura no rompe', () => {
  assert.equal(q('').amountCents, 0);
  assert.equal(q('   ').categoryId, null);
  assert.equal(q('asdf').amountCents, 0);
  assert.equal(q('asdf').note, 'asdf');
});

test('una frase completa se arma sola', () => {
  const r = q('35k mercado ayer');
  assert.deepEqual(
    { monto: r.amountCents, cat: r.categoryId, dia: r.day, nota: r.note },
    { monto: 3_500_000, cat: 'c-market', dia: '2026-12-02', nota: '' }
  );
});

/* ---------- Varios movimientos por línea ---------- */

test('la coma separa movimientos, salvo que sea un decimal', () => {
  const { entries } = parseQuickBatch('25.5$ aurora, 30$ comida', { today: HOY });
  assert.equal(entries.length, 2);
  assert.equal(entries[0].amountCents, 2_550);   // 25,50 $
  assert.equal(entries[0].currency, 'USD');
  assert.equal(entries[0].note, 'aurora');
  assert.equal(entries[1].amountCents, 3_000);
  assert.equal(entries[1].categoryId, 'c-food');

  // "1,5k" es un solo movimiento, no dos
  const { entries: dos } = parseQuickBatch('1,5k mercado, 2k taxi', { today: HOY });
  assert.equal(dos.length, 2);
  assert.equal(dos[0].amountCents, 150_000);     // Bs 1.500
  assert.equal(dos[1].amountCents, 200_000);     // Bs 2.000
  assert.equal(dos[1].categoryId, 'c-transport');
});

test('avisa los trozos sin monto en vez de perderlos', () => {
  const { entries, leftovers } = parseQuickBatch('25$ aurora, y el taxi', { today: HOY });
  assert.equal(entries.length, 1);
  assert.deepEqual(leftovers, ['y el taxi']);
});

test('sugiere categorías por la inicial y no confunde multiplicadores', () => {
  const cats = [
    { id: 'c-food', name: 'Comida' },
    { id: 'c-home', name: 'Casa' },
    { id: 'c-gas', name: 'Gasolina' }
  ];
  assert.deepEqual(suggestCategories('c', cats).map((c) => c.id), ['c-food', 'c-home']);
  assert.deepEqual(suggestCategories('g', cats).map((c) => c.id), ['c-gas']);
  assert.deepEqual(suggestCategories('ca', cats).map((c) => c.id), ['c-home']);
  assert.deepEqual(suggestCategories('m', cats), []);   // "m" son millones
  assert.deepEqual(suggestCategories('', cats), []);
});

test('la última palabra es la que se autocompleta', () => {
  assert.deepEqual(lastWord('25$ aurora'), { word: 'aurora', at: 4 });
  assert.equal(lastWord('35k mercado '), null);
  assert.equal(lastWord(''), null);
});

/* ---------- Lo de siempre (frecuentes) ---------- */

const txOf = (note, categoryId, amountOriginal, currencyOriginal = 'VES', ts = 0, kind = 'expense') =>
  ({ kind, note, categoryId, amountOriginal, currencyOriginal, ts });

test('detecta lo que se repite y con qué monto', () => {
  const list = [
    txOf('pasaje', 'c-transport', 1500, 'VES', 100),
    txOf('pasaje', 'c-transport', 1500, 'VES', 200),
    txOf('pasaje', 'c-transport', 2000, 'VES', 300),
    txOf('pasaje', 'c-transport', 1500, 'VES', 400),
    txOf('café', 'c-food', 500, 'VES', 50),
    txOf('café', 'c-food', 500, 'VES', 60),
    txOf('una sola vez', 'c-other', 9999, 'VES', 10)
  ];

  const out = computeFrequent(list, { kind: 'expense' });
  assert.equal(out.length, 2, 'los de una sola vez no cuentan');
  assert.equal(out[0].note, 'pasaje');
  assert.equal(out[0].count, 4);
  assert.equal(out[0].amountCents, 1500, 'el monto que más repite, no el último');
  assert.equal(out[0].categoryId, 'c-transport');
  assert.equal(out[1].note, 'café');
});

test('no mezcla notas distintas ni gastos con ingresos', () => {
  const list = [
    txOf('mercado', 'c-market', 1000, 'VES', 1),
    txOf('mercado semanal', 'c-market', 1000, 'VES', 2),
    txOf('mercado', 'c-market', 1000, 'VES', 3),
    txOf('mercado', 'c-market', 1000, 'VES', 4, 'income')
  ];

  const gastos = computeFrequent(list, { kind: 'expense' });
  assert.equal(gastos.length, 1);
  assert.equal(gastos[0].note, 'mercado');
  assert.equal(gastos[0].count, 2);

  const ingresos = computeFrequent(list, { kind: 'income', minCount: 1 });
  assert.equal(ingresos.length, 1);
  assert.equal(ingresos[0].kind, undefined); // el resultado no arrastra el tipo
});

test('respeta la moneda de los frecuentes', () => {
  const list = [
    txOf('uber', 'c-transport', 300, 'USD', 1),
    txOf('uber', 'c-transport', 300, 'USD', 2)
  ];
  const [f] = computeFrequent(list);
  assert.equal(f.currency, 'USD');
  assert.equal(f.amountCents, 300);
});

/* ---------- Recordatorio diario ---------- */

test('programa el recordatorio todos los días a la hora pedida', () => {
  assert.deepEqual(parseTime('21:00'), { hour: 21, minute: 0 });
  assert.deepEqual(parseTime('7:05'), { hour: 7, minute: 5 });
  assert.equal(parseTime('25:00'), null);
  assert.equal(parseTime('21:70'), null);
  assert.equal(parseTime('nueve'), null);

  assert.deepEqual(dailyTrigger('21:00'), { every: { hour: 21, minute: 0 } });
  assert.equal(dailyTrigger('no'), null);

  // Fuera del APK no hay plugin: no rompe, avisa que no está disponible.
  assert.equal(remindersAvailable(), false);
});

test('avisa de una deuda el día antes a las 9:00', () => {
  const now = new Date(2026, 11, 1, 12, 0, 0).getTime(); // 1 dic 2026, mediodía
  const when = debtReminderWhen('2026-12-10', now);

  assert.ok(when, 'debe haber aviso');
  assert.equal(when.getDate(), 9);       // un día antes
  assert.equal(when.getMonth(), 11);     // diciembre
  assert.equal(when.getHours(), 9);

  // Si el "día antes" ya pasó, no se programa nada.
  assert.equal(debtReminderWhen('2026-12-01', now), null);
  assert.equal(debtReminderWhen('2026-12-02', now), null); // hoy a las 9 ya pasó

  // Sin fecha no hay aviso.
  assert.equal(debtReminderWhen(null, now), null);

  // El id es numérico y estable (el plugin exige número).
  const a = debtReminderId('abc-123');
  assert.equal(a, debtReminderId('abc-123'));
  assert.equal(Number.isInteger(a), true);
  assert.notEqual(a, debtReminderId('abc-124'));
});

test('avisa de una pantalla vendida dos días antes', async () => {
  const { saleReminderWhen } = await import('../js/lib/reminders.js');
  const now = new Date(2026, 11, 1, 12, 0, 0).getTime(); // 1 dic 2026, mediodía

  // Vence el 10: avisa el 8 a las 10.
  const pronto = saleReminderWhen('2026-12-10', now);
  assert.equal(pronto.tipo, 'pronto');
  assert.equal(pronto.when.getDate(), 8);
  assert.equal(pronto.when.getHours(), 10);

  // Vence el 2: el aviso de dos días ya pasó, avisa el mismo día.
  const hoy = saleReminderWhen('2026-12-02', now);
  assert.equal(hoy.tipo, 'hoy');
  assert.equal(hoy.when.getDate(), 2);

  // Ya vencida: no se programa nada.
  assert.equal(saleReminderWhen('2026-11-01', now), null);
  assert.equal(saleReminderWhen(null, now), null);
});

/* ---------- Resumen semanal ---------- */

const CATS = [
  { id: 'c-food', name: 'Comida' },
  { id: 'c-transport', name: 'Transporte' },
  { id: 'c-other', name: 'Otros' }
];

test('el resumen semanal cuenta la semana y la categoría top', () => {
  const today = '2026-12-03'; // jueves; la semana empieza el lunes 30 nov
  const list = [
    { kind: 'expense', day: '2026-11-30', amountVes: 50000, amountUsd: 46, categoryId: 'c-food' },
    { kind: 'expense', day: '2026-12-02', amountVes: 30000, amountUsd: 28, categoryId: 'c-food' },
    { kind: 'expense', day: '2026-12-03', amountVes: 20000, amountUsd: 18, categoryId: 'c-transport' },
    { kind: 'expense', day: '2026-11-29', amountVes: 999999, amountUsd: 900, categoryId: 'c-other' }, // domingo anterior
    { kind: 'income', day: '2026-12-01', amountVes: 1000000, amountUsd: 900, categoryId: 'i-salary' }
  ];

  const msg = weeklyMessage(list, { today, cats: CATS });
  assert.ok(msg);
  assert.equal(msg.count, 3);
  assert.equal(msg.ves, 100000);              // 50k + 30k + 20k
  assert.match(msg.text, /Gastaste/);
  assert.match(msg.text, /Comida/);           // donde más se fue
  assert.ok(!msg.text.includes('999'), 'no cuenta el domingo anterior');
});

test('sin movimientos no hay resumen', () => {
  assert.equal(weeklyMessage([], { today: '2026-12-03', cats: CATS }), null);
  assert.equal(
    weeklyMessage([{ kind: 'expense', day: '2026-11-01', amountVes: 100, amountUsd: 1, categoryId: 'c-food' }],
      { today: '2026-12-03', cats: CATS }),
    null
  );
});

test('si solo hubo ingresos, lo dice en vez de mostrar cero', () => {
  const msg = weeklyMessage(
    [{ kind: 'income', day: '2026-12-01', amountVes: 500000, amountUsd: 460, categoryId: 'i-salary' }],
    { today: '2026-12-03', cats: CATS }
  );
  assert.match(msg.text, /Sin gastos/);
  assert.equal(msg.count, 0);
});

test('el resumen se programa el domingo al mediodía', () => {
  const jueves = new Date(2026, 11, 3, 15, 0, 0);
  const when = nextWeeklyWhen(jueves);
  assert.equal(when.getDay(), 0);      // domingo
  assert.equal(when.getDate(), 6);     // 6 dic
  assert.equal(when.getHours(), 12);

  // Domingo pasadas las 12:00 -> el de la semana siguiente.
  assert.equal(nextWeeklyWhen(new Date(2026, 11, 6, 13, 0, 0)).getDate(), 13);

  // Domingo antes del mediodía -> hoy mismo.
  assert.equal(nextWeeklyWhen(new Date(2026, 11, 6, 9, 0, 0)).getDate(), 6);
});

/* ---------- OCR de recibos ---------- */

test('entiende los formatos de monto de un recibo', () => {
  assert.equal(moneyFromToken('1.234,56'), 123456);
  assert.equal(moneyFromToken('1.234'), 123400);
  assert.equal(moneyFromToken('1234,56'), 123456);
  assert.equal(moneyFromToken('1,234.56'), 123456);
  assert.equal(moneyFromToken('45.000'), 4500000);
  assert.equal(moneyFromToken('12'), 1200);
  assert.equal(moneyFromToken(''), 0);
});

test('saca el TOTAL, no el subtotal ni el IVA', () => {
  const recibo = [
    'ABASTOS LA ECONOMIA',
    'RIF J-12345678-9',
    'SUBTOTAL 1.000,00',
    'IVA 16% 160,00',
    'TOTAL BS 1.160,00'
  ].join('\n');

  const r = parseReceipt(recibo);
  assert.equal(r.amountCents, 116000);
  assert.equal(r.currency, 'VES');
  assert.equal(r.merchant, 'ABASTOS LA ECONOMIA');
  assert.match(r.line, /TOTAL BS/);
});

test('detecta dólares por el símbolo', () => {
  const r = parseReceipt('TIENDA\nSUBTOTAL 10,00\nTOTAL A PAGAR: $ 12,50');
  assert.equal(r.amountCents, 1250);
  assert.equal(r.currency, 'USD');
});

test('aguanta TOTAL en mayúsculas raras y puntos de miles', () => {
  const r = parseReceipt('FARMACIA\nMONTO TOTAL Bs. 45.000');
  assert.equal(r.amountCents, 4500000);
  assert.equal(r.currency, 'VES');
});

test('sin línea de TOTAL usa el monto más grande', () => {
  const r = parseReceipt('ARTICULO 1   5.000,00\nARTICULO 2   12.000,00');
  assert.equal(r.amountCents, 1200000);
});

test('texto sin números o vacío no inventa nada', () => {
  assert.equal(parseReceipt(''), null);
  assert.equal(parseReceipt('   '), null);
  assert.equal(parseReceipt('GRACIAS POR SU COMPRA'), null);
});

/* ---------- Clave de la IA ---------- */

test('la clave de DeepSeek se muestra enmascarada, nunca entera', () => {
  assert.equal(maskKey(''), '');
  assert.equal(maskKey('corta'), '••••');
  assert.equal(maskKey('sk-abcdefghijklmnop'), 'sk-…mnop');

  const visible = maskKey('sk-1234567890abcdef');
  assert.ok(!visible.includes('7890'), 'no debe filtrar el medio de la clave');
  assert.equal(visible, 'sk-…cdef');
});

/* ---------- Lo que devuelve el modelo ---------- */

const AI_CATS = [
  { id: 'c-market', name: 'Mercado', kind: 'expense' },
  { id: 'c-other', name: 'Otros', kind: 'expense' },
  { id: 'i-other', name: 'Otros ingresos', kind: 'income' }
];

test('normaliza los ítems del modelo y descarta los inválidos', () => {
  const out = normalizeAiReceipt({
    comercio: 'Abastos',
    total: 47,
    items: [
      { desc: 'Leche', monto: 35, categoria: 'c-market', tipo: 'gasto', para: 'casa' },
      { desc: 'Galleta', monto: 12, categoria: 'c-inventada', tipo: 'gasto', para: 'personal' },
      { desc: 'Sin monto', monto: 0 },
      { desc: 'Negativo', monto: -5 },
      { desc: 'Cobro', monto: 45, categoria: 'i-other', tipo: 'ingreso', para: 'aurora' }
    ]
  }, { categories: AI_CATS, currency: 'VES' });

  assert.equal(out.items.length, 3, 'los montos inválidos no pasan');

  assert.equal(out.items[0].amountCents, 3500);
  assert.equal(out.items[0].categoryId, 'c-market');
  assert.equal(out.items[0].note, 'Leche', '"casa" no ensucia la nota');

  assert.equal(out.items[1].categoryId, 'c-other', 'categoría inventada -> Otros');
  assert.equal(out.items[1].note, 'Galleta · personal');

  assert.equal(out.items[2].kind, 'income');
  assert.equal(out.items[2].note, 'Cobro · aurora');
});

test('si el modelo no separa ítems, cae al total del recibo', () => {
  const out = normalizeAiReceipt(
    { comercio: 'Farmacia', total: 1160, items: [] },
    { categories: AI_CATS, currency: 'VES' }
  );
  assert.equal(out.items.length, 1);
  assert.equal(out.items[0].amountCents, 116000);
  assert.equal(out.items[0].note, 'Farmacia');
});

test('no repite el destinatario si la descripción ya lo dice', () => {
  const out = normalizeAiReceipt({
    items: [{ desc: 'Cobro a Aurora', monto: 12, categoria: 'i-other', para: 'aurora' }]
  }, { categories: AI_CATS, currency: 'VES' });

  assert.equal(out.items[0].note, 'Cobro a Aurora');
});

test('la moneda que dice el modelo manda sobre la del formulario', () => {  const out = normalizeAiReceipt(
    { moneda: 'USD', items: [{ desc: 'Café', monto: 3.5, categoria: 'c-other' }] },
    { categories: AI_CATS, currency: 'VES' }
  );
  assert.equal(out.items[0].currency, 'USD');

  // Si dice una moneda rara, se usa la del formulario.
  const raro = normalizeAiReceipt(
    { moneda: 'EUR', items: [{ desc: 'Café', monto: 3.5, categoria: 'c-other' }] },
    { categories: AI_CATS, currency: 'VES' }
  );
  assert.equal(raro.items[0].currency, 'VES');
});

test('sin nada usable no inventa movimientos', () => {
  const out = normalizeAiReceipt({ items: [] }, { categories: AI_CATS, currency: 'VES' });
  assert.equal(out.items.length, 0);
});

/* ---------- Lo que aprende ---------- */

test('saca la palabra que identifica un ítem', () => {
  assert.equal(learnKey('Galleta · personal'), 'galleta');
  assert.equal(learnKey('de la Leche entera'), 'leche');
  assert.equal(learnKey('  '), '');
});

test('aprende solo de lo que cambió', () => {
  const before = {
    items: [
      { desc: 'Leche', monto: 35, categoria: 'c-market', tipo: 'gasto', para: 'casa' },
      { desc: 'Galleta', monto: 12, categoria: 'c-other', tipo: 'gasto', para: 'personal' }
    ]
  };
  const after = {
    items: [
      { desc: 'Leche', monto: 35, categoria: 'c-market', tipo: 'gasto', para: 'casa' },
      { desc: 'Galleta', monto: 12, categoria: 'i-other', tipo: 'ingreso', para: 'aurora' }
    ]
  };

  const learned = learnFromDiff(before, after);
  assert.equal(learned.length, 1, 'solo la galleta cambió');
  assert.equal(learned[0].key, 'galleta');
  assert.equal(learned[0].tipo, 'ingreso');
  assert.equal(learned[0].para, 'aurora');
});

test('las reglas se acumulan sin duplicarse', () => {
  const uno = mergeRules([], [{ key: 'galleta', categoria: 'c-other', tipo: 'gasto', para: 'personal' }]);
  const dos = mergeRules(uno, [{ key: 'galleta', categoria: 'c-other', tipo: 'ingreso', para: 'aurora' }]);

  assert.equal(dos.length, 1, 'la misma palabra no se duplica');
  assert.equal(dos[0].hits, 2);
  assert.equal(dos[0].tipo, 'ingreso', 'vale la última corrección');
});

test('encuentra la regla aunque el plural cambie', () => {
  const rules = [{ key: 'galleta', categoria: 'c-other', tipo: 'gasto', para: 'personal' }];
  assert.ok(findRule('galletas de soda', rules));
  assert.ok(findRule('GALLETA', rules));
  assert.equal(findRule('leche', rules), null);
});

test('lo aprendido manda sobre lo que diga el modelo', () => {
  const rules = [{ key: 'galleta', categoria: 'c-other', tipo: 'ingreso', para: 'aurora' }];

  const out = normalizeAiReceipt({
    items: [{ desc: 'Galletas', monto: 12, categoria: 'c-market', tipo: 'gasto', para: 'casa' }]
  }, { categories: AI_CATS, currency: 'VES', rules });

  assert.equal(out.items[0].categoryId, 'c-other');
  assert.equal(out.items[0].kind, 'income');
  assert.equal(out.items[0].note, 'Galletas · aurora');
  assert.equal(out.items[0].learned, true);
});

/* ---------- Cuentas del teclado ---------- */

test('resuelve sumas, restas, multiplicaciones y divisiones', async () => {
  const { evaluate } = await import('../js/lib/calc.js');
  const r = (raw, opts) => evaluate(raw, { rate: 1000, target: 'USD', base: 'USD', ...opts });

  assert.equal(r('5+3').cents, 800);       // 8,00
  assert.equal(r('10-4').cents, 600);
  assert.equal(r('5*3').cents, 1500);
  assert.equal(r('10/4').cents, 250);
  assert.equal(r('1,5+2,25').cents, 375);  // 3,75
});

test('respeta la precedencia de × y ÷', async () => {
  const { evaluate } = await import('../js/lib/calc.js');
  const r = (raw) => evaluate(raw, { rate: 1000, target: 'USD', base: 'USD' }).cents;

  assert.equal(r('2+3*4'), 1400);   // 14, no 20
  assert.equal(r('2*3+4'), 1000);   // 10
  assert.equal(r('10-4/2'), 800);   // 8
});

test('mezcla bolívares y dólares con la tasa del día', async () => {
  const { evaluate } = await import('../js/lib/calc.js');

  // 1.000 Bs son 1 $ con tasa 1000; más 5 $ = 6 $
  const r = evaluate('1000b+5d', { rate: 1000, target: 'USD', base: 'USD' });
  assert.equal(r.ok, true);
  assert.equal(r.cents, 600);

  // Al revés: 5 $ + 1.000 Bs, en bolívares = 6.000 Bs
  const enBs = evaluate('5d+1000b', { rate: 1000, target: 'VES', base: 'VES' });
  assert.equal(enBs.cents, 600000);

  // Sin tasa no se inventa nada.
  const sinTasa = evaluate('1000b+5d', { rate: 0, target: 'USD', base: 'USD' });
  assert.equal(sinTasa.ok, false);
  assert.equal(sinTasa.error, 'sin tasa');
});

test('no permite cuentas inválidas', async () => {
  const { evaluate } = await import('../js/lib/calc.js');
  const r = (raw) => evaluate(raw, { rate: 1000, target: 'USD', base: 'USD' });

  assert.equal(r('5/0').ok, false);
  assert.equal(r('3-8').ok, false, 'un gasto no puede quedar negativo');
  assert.equal(r('').cents, 0);
  assert.equal(r('+').cents, 0, 'un operador solo no arma cuenta');
});

/* ---------- Teléfonos para WhatsApp ---------- */

test('prepara el teléfono como lo pide WhatsApp', async () => {
  const { waPhone, prettyPhone } = await import('../js/lib/phone.js');

  // Formato local venezolano -> internacional
  assert.equal(waPhone('0414-1234567'), '584141234567');
  assert.equal(waPhone('4141234567'), '584141234567');
  assert.equal(waPhone('+58 414 1234567'), '584141234567');
  assert.equal(waPhone('584141234567'), '584141234567');

  // Basura: no devuelve nada
  assert.equal(waPhone(''), '');
  assert.equal(waPhone('123'), '');

  // Para mostrar
  assert.equal(prettyPhone('584141234567'), '0414-1234567');
  assert.equal(prettyPhone('04141234567'), '0414-1234567');
});

/* ---------- Temas de color ---------- */

test('convierte colores y mide contraste', () => {
  assert.deepEqual(hslToRgb(0, 100, 50), [255, 0, 0]);
  assert.deepEqual(hslToRgb(120, 100, 50), [0, 255, 0]);
  assert.deepEqual(hexToRgb('#22D3EE'), [34, 211, 238]);
  assert.deepEqual(hexToRgb('#f00'), [255, 0, 0]);

  // Negro contra blanco es el máximo posible.
  assert.ok(contrast([0, 0, 0], [255, 255, 255]) > 20);

  // Sobre un color claro el texto va oscuro; sobre uno oscuro, blanco.
  assert.equal(inkFor([34, 211, 238]), '#06121A');
  assert.equal(inkFor([10, 12, 16]), '#FFFFFF');
});

test('todos los temas se ven bien en claro y oscuro', () => {
  const TEXT = { dark: [243, 246, 251], light: [14, 20, 28] };

  for (const preset of PRESETS) {
    for (const mode of ['dark', 'light']) {
      // El tema por defecto no toca el CSS original.
      if (preset.id === 'default') {
        assert.equal(paletteFor({ palette: preset.id }, mode), null);
        continue;
      }

      const vars = paletteFor({ palette: preset.id }, mode);
      const accent = hexToRgb(vars['--accent']);
      const ink = hexToRgb(vars['--accent-ink']);
      const bg = hexToRgb(vars['--bg']);
      const surface = hexToRgb(vars['--surface']);
      const text = TEXT[mode];

      const donde = `${preset.id} en ${mode}`;
      assert.ok(contrast(accent, bg) >= 3, `acento vs fondo (${donde})`);
      assert.ok(contrast(ink, accent) >= 4.5, `texto del botón (${donde})`);
      assert.ok(contrast(text, surface) >= 4.5, `texto principal (${donde})`);
      assert.match(vars['--accent-rgb'], /^\d+, \d+, \d+$/, `accent-rgb (${donde})`);
    }
  }
});

test('un color personalizado raro sigue siendo legible', () => {
  for (const color of ['#FFFF00', '#0000FF', '#000000', '#FFFFFF', '#7F7F7F']) {
    for (const mode of ['dark', 'light']) {
      const vars = paletteFor({ palette: 'custom', customColor: color }, mode);
      const accent = hexToRgb(vars['--accent']);
      const ink = hexToRgb(vars['--accent-ink']);

      assert.ok(contrast(ink, accent) >= 4.5, `${color} en ${mode}: texto del botón`);
    }
  }
});
