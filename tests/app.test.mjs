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
  assert.match(out.html, /Binance/);
  assert.ok(!out.html.includes('undefined'), 'no debe filtrar undefined');
  assert.ok(!out.html.includes('NaN'), 'no debe filtrar NaN');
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

test('la URL de tasas respeta el servidor configurado (Cordova)', async () => {
  const rates = await import('../js/lib/rates.js');

  store.state.settings.apiEndpoint = '';
  assert.match(rates.ratesUrl('2026-12-03'), /\/api\/rates\?date=2026-12-03/);

  store.state.settings.apiEndpoint = 'https://mi-app.pages.dev/api/rates';
  assert.equal(
    rates.ratesUrl('2026-12-03'),
    'https://mi-app.pages.dev/api/rates?date=2026-12-03&tz=America/Caracas'
  );

  // Basura en el campo: cae al servidor por defecto en vez de romper.
  store.state.settings.apiEndpoint = 'no-es-una-url';
  assert.match(rates.ratesUrl('2026-12-03'), /^\/api\/rates\?/);

  store.state.settings.apiEndpoint = '';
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
