/* Prueba de humo de la app completa: levanta un IndexedDB falso en memoria y
   renderiza las cuatro pantallas de verdad. Atrapa errores de plantilla,
   de cálculo y de integración sin necesitar navegador.

   Ejecutar:  node tests/app.test.mjs */

import test from 'node:test';
import assert from 'node:assert/strict';

/* ---------------- IndexedDB falso ---------------- */

const registry = new Map(); // dbName -> { stores: Map }

function req(value, delay = 0) {
  const r = { result: undefined, onsuccess: null, onerror: null };
  setTimeout(() => { r.result = value; r.onsuccess?.(); }, delay);
  return r;
}

class FakeStore {
  constructor(keyPath) {
    this.keyPath = keyPath;
    this.data = new Map();
    this.indexes = new Map();
  }
  createIndex(name, keyPath) { this.indexes.set(name, { name, keyPath }); }
  get indexNames() { return { contains: (n) => this.indexes.has(n) }; }
  _key(v) { return v?.[this.keyPath]; }
  put(value) {
    this.data.set(this._key(value), value);
    return req(this._key(value));
  }
  get(key) { return req(this.data.get(key)); }
  getAll() { return req([...this.data.values()]); }
  delete(key) { this.data.delete(key); return req(undefined); }
  clear() { this.data.clear(); return req(undefined); }
  count() { return req(this.data.size); }
  index(name) {
    const idx = this.indexes.get(name);
    const self = this;
    return {
      getAll(range) {
        let out = [...self.data.values()];
        if (range?.only != null) out = out.filter((v) => v[idx.keyPath] === range.only);
        else if (range) {
          out = out.filter((v) => {
            const k = v[idx.keyPath];
            return k >= range.lower && k <= range.upper;
          });
        }
        out.sort((a, b) => String(a[idx.keyPath]).localeCompare(String(b[idx.keyPath])));
        return req(out);
      }
    };
  }
}

function makeTx(meta) {
  const t = {
    oncomplete: null, onerror: null, onabort: null,
    objectStore(name) {
      const name2 = name;
      const db = meta.db;
      const s = db.stores.get(name2);
      if (!s) throw new Error(`store inexistente: ${name2}`);
      return s.store;
    }
  };
  setTimeout(() => t.oncomplete?.(), 8);
  return t;
}

function openFake(name, version) {
  const r = { result: null, onsuccess: null, onerror: null, onupgradeneeded: null, onblocked: null };

  setTimeout(() => {
    let entry = registry.get(name);
    const oldVersion = entry?.version || 0;
    if (!entry) {
      entry = { version: 0, stores: new Map() };
      registry.set(name, entry);
    }

    const db = {
      name,
      version,
      stores: entry.stores,
      objectStoreNames: { contains: (n) => entry.stores.has(n) },
      createObjectStore(storeName, opts) {
        const s = new FakeStore(opts?.keyPath);
        entry.stores.set(storeName, { store: s, keyPath: opts?.keyPath });
        return s;
      },
      transaction(names) {
        return makeTx({ db });
      }
    };

    r.result = db;
    r.transaction = db.transaction(['tx']);

    if (version > oldVersion) {
      entry.version = version;
      r.onupgradeneeded?.({ oldVersion, newVersion: version });
    }
    setTimeout(() => r.onsuccess?.(), 1);
  }, 0);

  return r;
}

globalThis.indexedDB = { open: openFake, deleteDatabase: () => req(undefined) };
globalThis.IDBKeyRange = {
  bound: (lower, upper) => ({ lower, upper }),
  only: (only) => ({ only })
};

/* ---------------- DOM mínimo ---------------- */

const noop = () => {};
globalThis.document = {
  documentElement: { dataset: {} },
  body: { style: {}, appendChild: noop, addEventListener: noop },
  querySelector: () => null,
  querySelectorAll: () => [],
  getElementById: () => null,
  addEventListener: noop,
  createElement: () => ({ style: {}, dataset: {}, appendChild: noop, addEventListener: noop, setAttribute: noop })
};
globalThis.window = {
  addEventListener: noop,
  matchMedia: () => ({ matches: false }),
  scrollTo: noop,
  scrollY: 0
};
globalThis.matchMedia = globalThis.window.matchMedia;
Object.defineProperty(globalThis, 'navigator', {
  value: { onLine: true, vibrate: noop },
  configurable: true,
  writable: true
});
globalThis.location = { protocol: 'http:', search: '', pathname: '/' };

/* ---------------- La app ---------------- */

const store = await import('../js/store.js');
const { db } = await import('../js/lib/db.js');
const home = await import('../js/screens/home.js');
const moves = await import('../js/screens/moves.js');
const analytics = await import('../js/screens/analytics.js');
const settings = await import('../js/screens/settings.js');
const { todayKey } = await import('../js/lib/dates.js');

test('inicializa con categorías y cuentas base', async () => {
  await store.init();
  assert.equal(store.state.ready, true);
  assert.ok(store.state.cats.length >= 15, `categorías: ${store.state.cats.length}`);
  assert.ok(store.state.accounts.length >= 5, `cuentas: ${store.state.accounts.length}`);
  assert.equal(store.state.cats.filter((c) => c.kind === 'expense').length, 12);
  assert.equal(store.state.cats.filter((c) => c.kind === 'income').length, 6);
});

test('registra un gasto en Bs y congela la tasa', async () => {
  const rate = 934.2954;
  const tx = await store.addTx({
    kind: 'expense',
    amountCents: 123456, // 1.234,56 Bs
    currency: 'VES',
    rate,
    rateSource: 'binance',
    categoryId: 'c-food',
    accountId: 'a-cash',
    note: 'almuerzo',
    day: todayKey()
  });

  assert.equal(tx.amountVes, 123456);
  assert.equal(tx.amountUsd, 132); // ≈ 1,32 $
  assert.equal(tx.rateUsed, rate);
  assert.equal(tx.month, todayKey().slice(0, 7));
  assert.equal(tx.deletedAt, null);

  const again = await store.addTx({
    kind: 'expense', amountCents: 123456, currency: 'VES',
    rate: 1100, rateSource: 'binance', categoryId: 'c-food',
    accountId: 'a-cash', note: 'otro día', day: todayKey()
  });
  // La tasa vieja no se toca aunque hoy valga otra.
  assert.equal(tx.rateUsed, rate);
  assert.notEqual(again.amountUsd, tx.amountUsd);
});

test('registra un ingreso en dólares', async () => {
  const tx = await store.addTx({
    kind: 'income', amountCents: 5000, currency: 'USD', rate: 1000,
    rateSource: 'bcv', categoryId: 'i-salary', accountId: 'a-bank',
    note: '', day: todayKey()
  });
  assert.equal(tx.amountUsd, 5000);
  assert.equal(tx.amountVes, 5_000_000); // 50 $ × 1.000
  assert.equal(tx.kind, 'income');

  // La moneda con la que registraste pasa a ser la del próximo movimiento:
  // se elige en la hoja (Bs / $), no en Ajustes, y queda guardada.
  assert.equal(store.state.settings.defaultCurrency, 'USD');
  const saved = await db.getKV('settings', null);
  assert.equal(saved.defaultCurrency, 'USD');
});

test('los agregados cuadran', async () => {
  const all = await db.listTx({ start: '2000-01-01', end: '2099-12-31' });
  const t = store.sum(all);
  assert.equal(t.count, 3);
  assert.equal(t.expenseVes, 246912);
  assert.equal(t.incomeVes, 5_000_000);
  assert.equal(t.netVes, 5_000_000 - 246912);

  const cats = store.byCategory(all, 'expense');
  assert.equal(cats.rows[0].id, 'c-food');
  assert.equal(cats.rows[0].count, 2);
});

test('cambiar la tasa del día no re-valora lo ya registrado', async () => {
  const before = store.sum(await db.listTx({ start: '2000-01-01', end: '2099-12-31' }));

  const rates = await import('../js/lib/rates.js');
  await rates.setManual(todayKey(), { bcv: 1500, binance: 1600 });

  const after = store.sum(await db.listTx({ start: '2000-01-01', end: '2099-12-31' }));
  assert.equal(after.expenseVes, before.expenseVes);
  assert.equal(after.expenseUsd, before.expenseUsd);
  assert.equal(after.incomeVes, before.incomeVes);
});

test('la tasa implícita sale de los montos congelados, no de la tasa de hoy', async () => {
  const list = await db.listTx({ start: '2000-01-01', end: '2099-12-31' });
  const exp = list.filter((t) => t.kind === 'expense');
  const ves = exp.reduce((a, t) => a + t.amountVes, 0);
  const usd = exp.reduce((a, t) => a + t.amountUsd, 0);
  const usadas = new Set(exp.map((t) => t.rateUsed));

  const imp = store.impliedRate(list, 'expense');
  assert.ok(imp, 'debe devolver una tasa');
  assert.equal(imp.source, 'binance');

  if (usadas.size === 1) {
    // Con una sola tasa, se muestra exacta (sin el ruido del redondeo).
    assert.equal(imp.exact, true);
    assert.equal(imp.rate, [...usadas][0]);
  } else {
    assert.equal(imp.exact, false);
    assert.ok(Math.abs(imp.rate - ves / usd) < 1e-9);
  }
});

test('editar un movimiento no lo re-valora con la tasa de hoy', () => {
  const tx = { day: '2026-12-03', rateSource: 'binance', rateUsed: 934.2954 };
  const hoy = 1600;

  // Sin tocar nada: se queda con la tasa original.
  assert.equal(
    store.rateForEdit(tx, { day: '2026-12-03', rateSource: 'binance', touched: false }, hoy),
    934.2954
  );
  // Si el usuario la cambia a mano, manda la nueva.
  assert.equal(
    store.rateForEdit(tx, { day: '2026-12-03', rateSource: 'binance', touched: true }, hoy),
    1600
  );
  // Si mueve el gasto a otro día, se resuelve la tasa de ese día.
  assert.equal(
    store.rateForEdit(tx, { day: '2026-12-02', rateSource: 'binance', touched: false }, hoy),
    1600
  );
  // Si cambia de BCV a Binance, también.
  assert.equal(
    store.rateForEdit(tx, { day: '2026-12-03', rateSource: 'bcv', touched: false }, hoy),
    1600
  );
});

test('renderiza la pantalla Hoy sin romperse', async () => {
  const out = await home.render();
  assert.equal(typeof out.html, 'string');
  assert.ok(out.html.length > 500);
  assert.match(out.html, /hero-amount/);
  assert.match(out.html, /Promedio/);
  assert.match(out.html, /data-hero-kind/, 'el hero tiene el selector Gastos/Ingresos');
  assert.ok(!out.html.includes('undefined'), 'no debe filtrar undefined');
  assert.ok(!out.html.includes('NaN'), 'no debe filtrar NaN');
});

test('el hero de Hoy puede mirar solo los ingresos', async () => {
  store.state.settings.homeKind = 'expense';
  const gastos = await home.render();
  assert.match(gastos.html, /Gasto de/);
  assert.match(gastos.html, /Últimos movimientos|Todavía no registras nada hoy/);

  store.state.settings.homeKind = 'income';
  const ingresos = await home.render();
  assert.match(ingresos.html, /Ingreso de/);
  assert.match(ingresos.html, /Por ingreso/);
  // Las tres estadísticas muestran Bs y su equivalente en $.
  assert.ok((ingresos.html.match(/hero-stat/g) || []).length === 3);
  assert.ok((ingresos.html.match(/<i class="num">/g) || []).length === 3);
  assert.ok(!ingresos.html.includes('NaN'));
  assert.ok(!ingresos.html.includes('undefined'));

  store.state.settings.homeKind = 'expense';
});

test('renderiza Movimientos', async () => {
  const out = await moves.render();
  assert.match(out.html, /Movimientos/);
  assert.match(out.html, /tx-list/);
  assert.ok(!out.html.includes('NaN'));
});

test('renderiza Análisis en los tres periodos y dos monedas', async () => {
  for (const period of ['day', 'month', 'year']) {
    for (const currency of ['VES', 'USD']) {
      analytics.setView({ period, currency });
      const out = await analytics.render();
      assert.match(out.html, /chart-card/, `${period}/${currency} debe traer gráfica`);
      assert.ok(!out.html.includes('NaN'), `${period}/${currency} sin NaN`);
      assert.ok(!out.html.includes('undefined'), `${period}/${currency} sin undefined`);
    }
  }
});

test('renderiza Ajustes', async () => {
  const out = await settings.render();
  assert.match(out.html, /Ajustes/);
  assert.match(out.html, /Respaldar todo/);
  assert.ok(!out.html.includes('NaN'));
});

test('exporta un respaldo con la forma esperada', async () => {
  const data = await db.exportAll();
  assert.equal(data.app, 'cuanto');
  assert.equal(data.transactions.length, 3);
  assert.ok(data.categories.length >= 15);
  assert.ok(data.settings.onboarded !== undefined || data.settings !== null);
});

test('borrar es lógico: el movimiento desaparece de las listas', async () => {
  const all = await db.listTx({ start: '2000-01-01', end: '2099-12-31' });
  const victim = all[0];
  await db.deleteTx(victim.id);
  const after = await db.listTx({ start: '2000-01-01', end: '2099-12-31' });
  assert.equal(after.length, all.length - 1);
  const raw = await db.get('tx', victim.id);
  assert.ok(raw.deletedAt > 0, 'debe quedar la marca de borrado');
});

test('la URL de tasas usa dolarapi por defecto y respeta un servidor propio', async () => {
  const rates = await import('../js/lib/rates.js');

  // Por defecto: dolarapi, sin fecha (esa API solo publica la tasa del día).
  store.state.settings.apiEndpoint = '';
  assert.equal(rates.ratesUrl('2026-12-03'), 'https://ve.dolarapi.com/v1/dolares');

  // Un endpoint propio sí lleva fecha y zona horaria.
  store.state.settings.apiEndpoint = 'https://mi-app.pages.dev/api/rates';
  assert.equal(
    rates.ratesUrl('2026-12-03'),
    'https://mi-app.pages.dev/api/rates?date=2026-12-03&tz=America/Caracas'
  );

  // Basura en el campo: cae al endpoint por defecto en vez de romper.
  store.state.settings.apiEndpoint = 'no-es-una-url';
  assert.equal(rates.ratesUrl('2026-12-03'), 'https://ve.dolarapi.com/v1/dolares');

  store.state.settings.apiEndpoint = '';
});

test('normaliza la respuesta de dolarapi (oficial + paralelo)', async () => {
  const rates = await import('../js/lib/rates.js');

  // Tal cual la devuelve https://ve.dolarapi.com/v1/dolares
  const payload = [
    { moneda: 'USD', fuente: 'oficial', nombre: 'Dólar', compra: null, venta: null, promedio: 934.2954, fechaActualizacion: '2026-12-03T00:00:00-04:00' },
    { moneda: 'USD', fuente: 'paralelo', nombre: 'Paralelo', compra: null, venta: null, promedio: 1082.231865, fechaActualizacion: '2026-12-03T21:01:19.574Z' }
  ];

  const parsed = rates.parseRatesPayload(payload);
  assert.equal(parsed.bcv, 934.2954);
  assert.equal(parsed.paralelo, 1082.231865);
  assert.equal(parsed.source, 'dolarapi');
  assert.equal(parsed.updatedAt, '2026-12-03T21:01:19.574Z');
  assert.equal(parsed.degraded, false);

  // El formato del endpoint propio sigue funcionando.
  const own = rates.parseRatesPayload({
    bcv: { rate: 900, source: 'dolarapi', stale: false },
    binance: { rate: 1000, buy: 1010, sell: 990, spread_pct: 2, samples: 30 },
    sources: ['dolarapi', 'binance_p2p']
  });
  assert.equal(own.bcv, 900);
  assert.equal(own.paralelo, 1000);
  assert.equal(own.buy, 1010);
  assert.equal(own.sell, 990);
  assert.equal(own.spreadPct, 2);

  // Si solo viene una de las dos, no explota.
  const soloOficial = rates.parseRatesPayload([{ fuente: 'oficial', promedio: 934.2954 }]);
  assert.equal(soloOficial.bcv, 934.2954);
  assert.equal(soloOficial.paralelo, 0);
  assert.equal(soloOficial.degraded, true);

  // Cualquier cosa rara: error controlado, no undefined.
  assert.throws(() => rates.parseRatesPayload([]), /sin tasas/);
  assert.throws(() => rates.parseRatesPayload(null), /vacía/);
});

test('takePhoto usa la cámara nativa cuando existe (Cordova)', async () => {
  const { takePhoto } = await import('../js/sheet.js');
  const bytes = Buffer.from('foto-falsa');

  let recibido = null;
  globalThis.Camera = {
    DestinationType: { DATA_URL: 0 },
    PictureSourceType: { CAMERA: 1 },
    MediaType: { PICTURE: 0 },
    getPicture(ok, _err, opts) {
      recibido = opts;
      ok(`data:image/jpeg;base64,${bytes.toString('base64')}`);
    }
  };

  let clicks = 0;
  const blob = await takePhoto({ click: () => { clicks++; } });

  assert.equal(clicks, 0, 'no debe abrir el input si hay plugin');
  assert.equal(recibido.destinationType, 0, 'DATA_URL evita file:// en el WebView');
  assert.equal(recibido.sourceType, 1, 'debe pedir la cámara, no la galería');
  assert.equal(recibido.targetWidth, 1600);
  assert.ok(blob instanceof Blob);
  assert.equal(blob.type, 'image/jpeg');
  assert.equal(await blob.text(), 'foto-falsa');

  delete globalThis.Camera;
});

test('takePhoto cae al input del navegador si no hay cámara nativa', async () => {
  const { takePhoto } = await import('../js/sheet.js');
  let clicks = 0;
  const out = await takePhoto({ click: () => { clicks++; } });
  assert.equal(out, null);
  assert.equal(clicks, 1);
});

test('takePhoto no rompe si el usuario cancela la cámara', async () => {
  const { takePhoto } = await import('../js/sheet.js');
  globalThis.Camera = {
    DestinationType: { DATA_URL: 0 },
    PictureSourceType: { CAMERA: 1 },
    getPicture(_ok, err) { err('User cancelled pictures selection'); }
  };
  let clicks = 0;
  const out = await takePhoto({ click: () => { clicks++; } });
  assert.equal(out, null);
  assert.equal(clicks, 0, 'cancelar no debe abrir el selector de archivos');
  delete globalThis.Camera;
});

/* ---------------- Deudas ---------------- */

const totalsNow = async () => store.sum(await db.listTx({ start: '2000-01-01', end: '2099-12-31' }));

test('una deuda NO entra en los gastos hasta que se paga', async () => {
  const before = await totalsNow();

  const debt = await store.addDebt({
    what: 'Alquiler de diciembre',
    amountCents: 50000, // 500,00 Bs
    currency: 'VES',
    categoryId: 'c-services',
    dueDate: null
  });

  const after = await totalsNow();
  assert.equal(after.expenseVes, before.expenseVes, 'el gasto no cambia');
  assert.equal(after.count, before.count, 'no se crea ninguna transacción');

  const list = await db.listDebts();
  assert.equal(list.length, 1);
  assert.equal(list[0].id, debt.id);
  assert.equal(list[0].paidAt, null);

  const t = store.debtTotals(list, 1600);
  assert.equal(t.pending, 1);
  assert.equal(t.ves, 50000);
  assert.equal(t.paid, 0);
});

test('un abono parcial registra su gasto y deja saldo pendiente', async () => {
  const before = await totalsNow();
  const [debt] = await db.listDebts();

  const { tx, payment, remaining } = await store.payDebt(debt.id, {
    amountCents: 20000, // 200 de los 500
    day: todayKey(), rate: 1600, rateSource: 'binance'
  });

  assert.equal(tx.amountVes, 20000);
  assert.equal(tx.rateUsed, 1600);
  assert.equal(payment.amountCents, 20000);
  assert.equal(remaining, 30000);

  const after = await totalsNow();
  assert.equal(after.expenseVes, before.expenseVes + 20000, 'solo suma el abono');

  const [d] = await db.listDebts();
  assert.equal(d.payments.length, 1);
  assert.equal(d.paidAt, null, 'sigue pendiente');

  const t = store.debtTotals([d], 1600);
  assert.equal(t.pending, 1);
  assert.equal(t.partial, 1);
  assert.equal(t.ves, 30000, 'solo cuenta el saldo, no el monto original');
  assert.equal(store.debtRemainingCents(d), 30000);
  assert.equal(store.debtPaidCents(d), 20000);
});

test('no se puede abonar más que el saldo', async () => {
  const [debt] = await db.listDebts();

  const { tx, remaining } = await store.payDebt(debt.id, {
    amountCents: 999999, day: todayKey(), rate: 1600, rateSource: 'binance'
  });

  assert.equal(tx.amountVes, 30000, 'se recorta al saldo');
  assert.equal(remaining, 0);
});

test('abonar el resto salda la deuda', async () => {
  const after = await totalsNow();
  const [debt] = await db.listDebts();

  assert.equal(debt.payments.length, 2);
  assert.ok(debt.paidAt > 0);
  assert.equal(store.debtRemainingCents(debt), 0);
  assert.equal(store.isDebtSettled(debt), true);

  const t = store.debtTotals([debt], 1600);
  assert.equal(t.pending, 0);
  assert.equal(t.paid, 1);
  assert.equal(t.ves, 0);
  assert.ok(after.expenseVes > 0);
});

test('borrar un abono devuelve el saldo y borra su gasto', async () => {
  const before = await totalsNow();
  const [debt] = await db.listDebts();
  const first = debt.payments[0];

  const updated = await store.removeDebtPayment(debt.id, first.id);

  assert.equal(updated.payments.length, 1);
  assert.equal(store.debtRemainingCents(updated), 20000, 'vuelve a deber 200');

  const after = await totalsNow();
  assert.equal(after.count, before.count - 1, 'el gasto de ese abono se borra');
  assert.equal(after.expenseVes, before.expenseVes - first.amountCents);
});

test('volver a pendiente deshace todos los abonos', async () => {
  const before = await totalsNow();
  const [debt] = await db.listDebts();

  await store.unpayDebt(debt.id);

  const after = await totalsNow();
  assert.equal(after.count, before.count - 1, 'se borra el gasto del abono');

  const [pending] = await db.listDebts();
  assert.equal(pending.payments.length, 0);
  assert.equal(pending.paidAt, null);
  assert.equal(store.debtRemainingCents(pending), 50000, 'vuelve al monto completo');
});

test('borrar una deuda no toca los gastos', async () => {
  const before = await totalsNow();
  const [debt] = await db.listDebts();

  await store.deleteDebt(debt.id);

  assert.equal(await db.listDebts().then((l) => l.length), 0);
  const after = await totalsNow();
  assert.equal(after.expenseVes, before.expenseVes);
  assert.equal(after.count, before.count);
});

test('normaliza deudas viejas que guardaban un solo pago', () => {
  const vieja = store.normalizeDebt({
    id: 'x', what: 'Vieja', amountCents: 40000, currency: 'VES',
    paidAt: 1234, paidDay: '2026-12-01', paidTxId: 'tx-1', ratePaid: 900
  });
  assert.equal(vieja.payments.length, 1);
  assert.equal(vieja.payments[0].amountCents, 40000);
  assert.equal(vieja.payments[0].txId, 'tx-1');
  assert.equal(store.debtRemainingCents(vieja), 0);
  assert.equal(store.isDebtSettled(vieja), true);
});

test('renderiza Deudas sin romperse', async () => {
  const debts = await import('../js/screens/debts.js');

  // Vacía
  let out = await debts.render();
  assert.match(out.html, /Deudas/);
  assert.match(out.html, /No tienes deudas anotadas/);
  assert.ok(!out.html.includes('NaN'));
  assert.ok(!out.html.includes('undefined'));

  // Con una pendiente, una abonada a medias y una pagada
  const d1 = await store.addDebt({
    what: 'Celular', amountCents: 20000, currency: 'USD',
    categoryId: 'c-other', dueDate: '2020-01-01'
  });
  const d2 = await store.addDebt({
    what: 'Cena', amountCents: 30000, currency: 'VES', categoryId: 'c-food'
  });
  await store.payDebt(d2.id, { day: todayKey(), rate: 1000, rateSource: 'binance' });

  const d3 = await store.addDebt({
    what: 'Nevera', amountCents: 100000, currency: 'VES', categoryId: 'c-home'
  });
  await store.payDebt(d3.id, { amountCents: 40000, day: todayKey(), rate: 1000, rateSource: 'binance' });
  await store.payDebt(d1.id, { amountCents: 5000, day: todayKey(), rate: 1000, rateSource: 'binance' });

  out = await debts.render();
  assert.match(out.html, /Celular/);
  assert.match(out.html, /Cena/);
  assert.match(out.html, /Nevera/);
  assert.match(out.html, /tx-list/);
  assert.match(out.html, /Abonado/, 'las parciales muestran lo abonado');
  assert.ok(!out.html.includes('NaN'));
  assert.ok(!out.html.includes('undefined'));

  // Y el respaldo las incluye (las borradas quedan marcadas, como en `tx`).
  const backup = await db.exportAll();
  assert.equal(backup.debts.filter((d) => !d.deletedAt).length, 3);
  assert.ok(backup.debts.some((d) => d.id === d1.id));
});

test('lo que me deben: cobrar es un ingreso, no un gasto', async () => {
  const antes = await totalsNow();

  const debe = await store.addDebt({
    what: 'Le presté a Aurora',
    dir: 'owed',
    amountCents: 30000,
    currency: 'VES',
    categoryId: 'c-other',
    dueDate: null
  });

  // Antes de cobrar no toca ningún total.
  const medio = await totalsNow();
  assert.equal(medio.incomeVes, antes.incomeVes, 'lo que me deben no es ingreso todavía');
  assert.equal(medio.expenseVes, antes.expenseVes, 'tampoco es gasto');

  const { tx, remaining } = await store.payDebt(debe.id, {
    amountCents: 30000, day: todayKey(), rate: 1000, rateSource: 'binance', accountId: 'a-bank'
  });

  assert.equal(tx.kind, 'income', 'cobrar suma a los ingresos');
  assert.equal(tx.accountId, 'a-bank', 'queda en la cuenta donde entró');
  assert.equal(remaining, 0);

  const despues = await totalsNow();
  assert.equal(despues.incomeVes, antes.incomeVes + 30000);
  assert.equal(despues.expenseVes, antes.expenseVes, 'no suma como gasto');

  // El switch usa la misma lista pero separada por lado.
  await store.saveSettings({ debtsView: 'owed' });
  const deudas = await import('../js/screens/debts.js');
  const out = await deudas.render();
  assert.match(out.html, /Me deben/);
  assert.match(out.html, /Le presté a Aurora/);

  await store.saveSettings({ debtsView: 'owe' });
  const otro = await deudas.render();
  assert.ok(!otro.html.includes('Le presté a Aurora'), 'no se mezclan los dos lados');
});

test('el HTML de cada pantalla tiene las etiquetas balanceadas', async () => {
  // Un </div> de mas cierra el contenedor antes de tiempo y deja las secciones
  // pegadas a los bordes: el bug tiene que romper una prueba, no la app.
  const modulos = {
    home: await import('../js/screens/home.js'),
    moves: await import('../js/screens/moves.js'),
    debts: await import('../js/screens/debts.js'),
    analytics: await import('../js/screens/analytics.js'),
    settings: await import('../js/screens/settings.js'),
    services: await import('../js/screens/services.js')
  };

  for (const [nombre, mod] of Object.entries(modulos)) {
    const { html } = await mod.render();
    const abre = (html.match(/<div/g) || []).length;
    const cierra = (html.match(/<\/div>/g) || []).length;
    assert.equal(abre, cierra, nombre + ': ' + abre + ' <div> contra ' + cierra + ' </div>');
  }
});

test('servicios: borrar una pantalla', async () => {
  const nets = (await store.listServices()).find((s) => s.id === 's-netflix');
  const { sub, slots } = await store.addSub({ serviceId: nets.id, email: 'borrar@cuanto.app', profiles: 3, extras: 1 });
  assert.equal((await store.listSlots(sub.id)).length, 4);

  // Con cliente adentro no se borra: primero se suspende.
  await store.sellSlot({ slotId: slots[1].id, client: 'Ana', months: 1 });
  await assert.rejects(() => store.deleteSlot(slots[1].id), /ocupada/);

  // Libre sí, y la cuenta baja su cuenta de puestos.
  await store.deleteSlot(slots[0].id);
  const quedan = await store.listSlots(sub.id);
  assert.equal(quedan.length, 3);
  assert.equal(quedan.filter((s) => s.type === 'profile').length, 2, 'quedan 2 perfiles');

  // Sin huecos: los perfiles se renumeran 1, 2.
  const indices = quedan.filter((s) => s.type === 'profile').map((s) => s.index).sort((a, b) => a - b);
  assert.deepEqual(indices, [1, 2]);

  // La cuenta quedó coherente: editar a 2 no vuelve a crear el borrado.
  await store.updateSub(sub.id, { profiles: 2 });
  assert.equal((await store.listSlots(sub.id)).filter((s) => s.type === 'profile').length, 2);
});

test('servicios: editar y borrar una cuenta', async () => {
  const nets = (await store.listServices()).find((s) => s.id === 's-netflix');
  const { sub } = await store.addSub({ serviceId: nets.id, email: 'editar@cuanto.app', profiles: 4, extras: 2 });
  assert.equal((await store.listSlots(sub.id)).length, 6);

  // Se venden 3 perfiles de los 4.
  const perfiles = (await store.listSlots(sub.id)).filter((s) => s.type === 'profile');
  for (const p of perfiles.slice(0, 3)) {
    await store.sellSlot({ slotId: p.id, client: 'Cliente ' + p.index, months: 1 });
  }

  // Bajar a 2 no se puede: hay 3 ocupados.
  await assert.rejects(() => store.updateSub(sub.id, { profiles: 2 }), /ocupad/);

  // Bajar a 3 sí: el cuarto estaba libre.
  await store.updateSub(sub.id, { profiles: 3 });
  assert.equal((await store.listSlots(sub.id)).filter((s) => s.type === 'profile').length, 3);

  // Subir a 5 agrega dos puestos nuevos.
  await store.updateSub(sub.id, { profiles: 5 });
  assert.equal((await store.listSlots(sub.id)).filter((s) => s.type === 'profile').length, 5);

  // Borrar la cuenta libera lo vendido y se lleva sus puestos.
  await store.deleteSub(sub.id);
  assert.equal((await store.listSlots(sub.id)).length, 0, 'no quedan puestos');
  const activas = (await store.listSales()).filter((s) => s.status === 'active' && s.subId === sub.id);
  assert.equal(activas.length, 0, 'nada queda activo');
});

test('metas de ahorro: juntar no es gastar', async () => {
  const antes = await totalsNow();

  const meta = await store.addGoal({ name: 'Nevera', targetCents: 500000, currency: 'VES' });
  assert.equal(store.goalSavedCents(meta), 0);
  assert.equal(store.goalLeftCents(meta), 500000);
  assert.equal(store.goalProgress(meta), 0);

  const conAporte = await store.addToGoal(meta.id, { amountCents: 200000 });
  assert.equal(store.goalSavedCents(conAporte), 200000);
  assert.equal(store.goalLeftCents(conAporte), 300000);
  assert.equal(Math.round(store.goalProgress(conAporte) * 100), 40);

  // Ahorrar NO toca los totales del mes.
  const despues = await totalsNow();
  assert.equal(despues.expenseVes, antes.expenseVes, 'aportar no es un gasto');
  assert.equal(despues.incomeVes, antes.incomeVes);

  // Al completarla, falta 0 y el progreso queda en 100.
  await store.addToGoal(meta.id, { amountCents: 300000 });
  const [final] = (await store.listGoals()).filter((g) => g.id === meta.id);
  assert.equal(store.goalLeftCents(final), 0);
  assert.equal(Math.round(store.goalProgress(final) * 100), 100);
});

test('una deuda guarda su captura, igual que un movimiento', async () => {
  const d = await store.addDebt({ what: 'Préstamo para la medicina', amountCents: 100000, dir: 'owed', currency: 'VES' });

  const blob = { bytes: 'captura-falsa' };
  await db.putShot(d.id, blob);

  const guardada = await db.getShot(d.id);
  assert.ok(guardada, 'la captura queda guardada');
  assert.deepEqual(guardada.blob, blob);

  await db.delShot(d.id);
  assert.ok(!(await db.getShot(d.id)), 'se puede quitar');
});

test('el respaldo lleva las fotos y las metas', async () => {
  const d = await store.addDebt({ what: 'Préstamo con captura', amountCents: 50000, dir: 'owed', currency: 'VES' });
  const bytes = new Uint8Array([1, 2, 3, 4, 255, 254]);
  const foto = new Blob([bytes], { type: 'image/webp' });
  await db.putShot(d.id, foto);

  const meta = await store.addGoal({ name: 'Respaldo con metas', targetCents: 100000, currency: 'VES' });
  await store.addToGoal(meta.id, { amountCents: 25000 });

  const exportado = await db.exportAll();

  assert.ok(Array.isArray(exportado.shots) && exportado.shots.length > 0, 'las capturas van en el respaldo');
  const guardada = exportado.shots.find((s) => s.txId === d.id);
  assert.ok(guardada, 'la captura de la deuda está');
  assert.ok(typeof guardada.blob === 'string' && guardada.blob.startsWith('data:'), 'va en base64');

  assert.ok(exportado.goals.some((g) => g.id === meta.id), 'las metas también');

  // Importar en una base limpia devuelve la foto como Blob y la meta con su aporte.
  await db.wipe();
  await db.importAll(exportado);

  const vuelta = await db.getShot(d.id);
  assert.ok(vuelta?.blob instanceof Blob, 'la foto vuelve como Blob');
  assert.equal(vuelta.blob.size, foto.size, 'con los mismos bytes');

  const metas = await store.listGoals();
  const metaVuelta = metas.find((g) => g.id === meta.id);
  assert.ok(metaVuelta, 'la meta vuelve');
  assert.equal(store.goalSavedCents(metaVuelta), 25000);
});

/* ---------- Actualizador ---------- */

test('compara versiones para saber si hay actualización', async () => {
  const { isNewer } = await import('../js/lib/update.js');
  assert.equal(isNewer('1.0.26', '1.0.25'), true);
  assert.equal(isNewer('1.0.25', '1.0.25'), false);
  assert.equal(isNewer('1.1.0', '1.0.99'), true);
  assert.equal(isNewer('0.9.9', '1.0.0'), false);
  assert.equal(isNewer('2.0.0', '1.99.99'), true);
});

test('lee el version.json publicado y arma el enlace del APK', async () => {
  const update = await import('../js/lib/update.js');
  const original = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: true,
    json: async () => ({ version: '9.9.9', apk: 'Cuanto-9.9.9.apk', size: 123 })
  });

  try {
    const res = await update.checkForUpdate('https://ejemplo.dev/', { force: true });
    assert.equal(res.ok, true);
    assert.equal(res.hasUpdate, true);
    assert.equal(res.apkUrl, 'https://ejemplo.dev/Cuanto-9.9.9.apk');
  } finally {
    globalThis.fetch = original;
  }

  // Sin dirección no intenta nada.
  const vacio = await update.checkForUpdate('');
  assert.equal(vacio.ok, false);
});

/* ---------- Servicios: pantallas que vendo ---------- */
test('servicios: vender, renovar y suspender un puesto', async () => {
  const nets = (await store.listServices()).find((s) => s.id === 's-netflix');
  assert.ok(nets, 'los servicios base se siembran solos');

  const { slots } = await store.addSub({ serviceId: nets.id, email: 'prueba@cuanto.app', profiles: 2, extras: 1 });
  const [p1, , extra] = slots;

  // El vencimiento se calcula solo, respetando el fin de mes.
  const venta = await store.sellSlot({ slotId: p1.id, client: 'Ana', months: 1, priceCents: 500, startDay: '2026-01-31' });
  assert.equal(venta.dueDate, '2026-02-28');
  assert.equal(venta.status, 'active');

  // Un puesto ocupado no se puede vender dos veces.
  await assert.rejects(() => store.sellSlot({ slotId: p1.id, client: 'Luis', months: 1 }));

  // Renueva desde el vencimiento, no desde hoy.
  const renovada = await store.renewSale(venta.id, 1);
  assert.equal(renovada.dueDate, '2026-03-28');

  // Suspender libera el puesto y deja la venta en el historial.
  await store.releaseSale(venta.id);
  const todas = await store.listSales();
  assert.equal(store.activeSaleOf(todas, p1.id), null);
  assert.ok(todas.some((s) => s.id === venta.id && s.status === 'released'), 'no se borra: se suspende');

  // Y ahora sí entra otro cliente.
  const otra = await store.sellSlot({ slotId: p1.id, client: 'Luis', months: 1 });
  assert.equal(otra.client, 'Luis');

  // El miembro extra sale más caro que el perfil.
  const extraVenta = await store.sellSlot({ slotId: extra.id, client: 'Pedro', months: 1 });
  assert.equal(extraVenta.priceCents, nets.extraPrice);
  assert.ok(nets.extraPrice > nets.profilePrice);

  // Cobrar registra un ingreso real.
  const antes = await totalsNow();
  const { tx } = await store.paySale(extraVenta.id, { accountId: 'a-bank', day: todayKey(), rate: 40, rateSource: 'binance' });
  assert.equal(tx.kind, 'income');
  const despues = await totalsNow();
  assert.ok(despues.incomeVes > antes.incomeVes, 'cobrar suma a los ingresos');
});

