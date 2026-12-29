/* IndexedDB — la fuente de verdad. Nada de red aquí.
   API pequeña sobre promesas + un bus de cambios para que la UI reaccione. */

const DB_NAME = 'cuanto';
const DB_VERSION = 7;

let _db = null;
let _opening = null;
const listeners = new Set();

export function onChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function emit(what) {
  for (const fn of listeners) {
    try { fn(what); } catch (err) { console.error('[db] listener', err); }
  }
}

export function uid() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  // Fallback razonable y ordenable por tiempo.
  const rnd = () => Math.floor(Math.random() * 0xffff).toString(16).padStart(4, '0');
  return `${Date.now().toString(16)}-${rnd()}-${rnd()}-${rnd()}-${rnd()}${rnd()}`;
}

export function open() {
  if (_db) return Promise.resolve(_db);
  if (_opening) return _opening;

  if (!globalThis.indexedDB) {
    return Promise.reject(new Error(
      'Este entorno no permite guardar datos locales (IndexedDB). ' +
      'En Cordova usa el esquema https://localhost en lugar de file://.'
    ));
  }

  _opening = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);

    // Si otra pestaña con una versión vieja tiene la base abierta, el
    // navegador bloquea el upgrade y esto se quedaba colgado en el logo.
    const watchdog = setTimeout(() => {
      reject(new Error('La base de datos está bloqueada por otra pestaña. Cierra las demás pestañas de Cuánto y recarga.'));
    }, 8000);

    const done = (fn) => (value) => { clearTimeout(watchdog); fn(value); };

    req.onupgradeneeded = (e) => {
      const db = req.result;
      const old = e.oldVersion;

      if (!db.objectStoreNames.contains('tx')) {
        const s = db.createObjectStore('tx', { keyPath: 'id' });
        s.createIndex('by_day', 'day');
        s.createIndex('by_month', 'month');
        s.createIndex('by_kind', 'kind');
        s.createIndex('by_cat', 'categoryId');
        s.createIndex('by_updated', 'updatedAt');
      }
      if (!db.objectStoreNames.contains('rates')) {
        db.createObjectStore('rates', { keyPath: 'date' });
      }
      if (!db.objectStoreNames.contains('cats')) {
        const s = db.createObjectStore('cats', { keyPath: 'id' });
        s.createIndex('by_kind', 'kind');
      }
      if (!db.objectStoreNames.contains('accounts')) {
        db.createObjectStore('accounts', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('shots')) {
        db.createObjectStore('shots', { keyPath: 'txId' });
      }
      if (!db.objectStoreNames.contains('kv')) {
        db.createObjectStore('kv', { keyPath: 'k' });
      }
      if (!db.objectStoreNames.contains('debts')) {
        // Deudas: viven aparte de `tx` a propósito. Una deuda no es un gasto
        // hasta que se paga; ese día se crea la transacción real y se enlaza.
        const s = db.createObjectStore('debts', { keyPath: 'id' });
        s.createIndex('by_due', 'dueDate');
        s.createIndex('by_updated', 'updatedAt');
      }
      if (!db.objectStoreNames.contains('goals')) {
        // Metas de ahorro: lo que quiero juntar y lo que llevo.
        db.createObjectStore('goals', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('services')) {
        // Servicios que vendo (Netflix, Disney+, Crunchyroll, Spotify...).
        db.createObjectStore('services', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('subs')) {
        // Cuentas reales de cada servicio: el correo con el que entro y
        // cuántos perfiles y miembros extra permite esa cuenta.
        const s = db.createObjectStore('subs', { keyPath: 'id' });
        s.createIndex('by_service', 'serviceId');
      }
      if (!db.objectStoreNames.contains('slots')) {
        // Un puesto dentro de una cuenta: perfil normal o miembro extra.
        const s = db.createObjectStore('slots', { keyPath: 'id' });
        s.createIndex('by_sub', 'subId');
      }
      if (!db.objectStoreNames.contains('sales')) {
        // Venta = ese puesto ocupado por alguien hasta una fecha.
        const s = db.createObjectStore('sales', { keyPath: 'id' });
        s.createIndex('by_slot', 'slotId');
        s.createIndex('by_due', 'dueDate');
      }
      if (old < 4 && db.objectStoreNames.contains('tx')) {
        // índices añadidos en v4
        const tx = req.transaction.objectStore('tx');
        if (!tx.indexNames.contains('by_month')) tx.createIndex('by_month', 'month');
      }
    };

    req.onsuccess = done(() => { _db = req.result; resolve(_db); });
    req.onerror = done(() => reject(req.error));
    req.onblocked = () => {
      clearTimeout(watchdog);
      reject(new Error('Otra pestaña de Cuánto está abierta con una versión anterior. Ciérrala y recarga.'));
    };
  });

  return _opening;
}

function wrap(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function store(name, mode = 'readonly') {
  const db = await open();
  return db.transaction(name, mode).objectStore(name);
}

export const db = {
  async get(ns, key) {
    return wrap((await store(ns)).get(key));
  },

  async all(ns) {
    return wrap((await store(ns)).getAll());
  },

  async put(ns, value, silent = false) {
    const s = await store(ns, 'readwrite');
    const res = await wrap(s.put(value));
    if (!silent) emit({ ns, type: 'put', value });
    return res;
  },

  async bulkPut(ns, values, silent = false) {
    if (!values.length) return;
    const d = await open();
    const t = d.transaction(ns, 'readwrite');
    const s = t.objectStore(ns);
    for (const v of values) s.put(v);
    await new Promise((res, rej) => {
      t.oncomplete = res;
      t.onerror = () => rej(t.error);
      t.onabort = () => rej(t.error);
    });
    if (!silent) emit({ ns, type: 'bulk', count: values.length });
  },

  async del(ns, key, silent = false) {
    const s = await store(ns, 'readwrite');
    await wrap(s.delete(key));
    if (!silent) emit({ ns, type: 'del', key });
  },

  async index(ns, indexName, range = null) {
    const s = await store(ns);
    return wrap(s.index(indexName).getAll(range));
  },

  async count(ns) {
    return wrap((await store(ns)).count());
  },

  async clear(ns) {
    const s = await store(ns, 'readwrite');
    await wrap(s.clear());
    emit({ ns, type: 'clear' });
  },

  /* --- key/value para ajustes --- */
  async getKV(k, fallback = undefined) {
    const row = await this.get('kv', k);
    return row ? row.v : fallback;
  },

  async setKV(k, v) {
    const s = await store('kv', 'readwrite');
    await wrap(s.put({ k, v }));
    emit({ ns: 'kv', type: 'set', key: k });
  },

  /* --- transacciones --- */
  async listTx({ start, end } = {}) {
    const s = await store('tx');
    const idx = s.index('by_day');
    const range = start && end ? IDBKeyRange.bound(start, end) : null;
    const out = await wrap(range ? idx.getAll(range) : idx.getAll());
    return out.filter((t) => !t.deletedAt);
  },

  async listTxInMonth(month) {
    const s = await store('tx');
    const idx = s.index('by_month');
    const out = await wrap(idx.getAll(IDBKeyRange.only(month)));
    return out.filter((t) => !t.deletedAt);
  },

  async saveTx(tx) {
    tx.updatedAt = Date.now();
    await this.put('tx', tx);
    return tx;
  },

  async deleteTx(id) {
    const t = await this.get('tx', id);
    if (!t) return;
    t.deletedAt = Date.now();
    t.updatedAt = Date.now();
    await this.put('tx', t);
    await this.del('shots', id, true);
  },

  /* --- deudas --- */
  async listDebts() {
    const out = await this.all('debts');
    return out.filter((d) => !d.deletedAt);
  },

  async saveDebt(debt) {
    debt.updatedAt = Date.now();
    await this.put('debts', debt);
    return debt;
  },

  async deleteDebt(id) {
    const d = await this.get('debts', id);
    if (!d) return;
    d.deletedAt = Date.now();
    d.updatedAt = Date.now();
    await this.put('debts', d);
  },

  /* --- capturas --- */
  async putShot(txId, blob, meta = {}) {
    return this.put('shots', { txId, blob, ...meta }, true);
  },
  async getShot(txId) {
    return this.get('shots', txId);
  },
  async delShot(txId) {
    return this.del('shots', txId, true);
  },

  /* --- respaldo --- */

  /* --- respaldo --- */
  async exportAll() {
    // La clave de la IA no se exporta: un respaldo puede terminar compartido.
    const kv = (await this.all('kv')).filter((r) => r.k !== 'aiKey');
    return {
      app: 'cuanto',
      version: DB_VERSION,
      exportedAt: new Date().toISOString(),
      settings: Object.fromEntries(kv.map((r) => [r.k, r.v])),
      categories: await this.all('cats'),
      accounts: await this.all('accounts'),
      transactions: await this.all('tx'),
      debts: await this.all('debts'),
      services: await this.all('services'),
      subs: await this.all('subs'),
      slots: await this.all('slots'),
      sales: await this.all('sales'),
      goals: await this.all('goals'),
      rates: await this.all('rates'),

      // Las capturas viajan en base64: un respaldo sin fotos no es completo.
      shots: await (async () => {
        const lista = await this.all('shots');
        return Promise.all(lista.map(async (s) => ({
          ...s,
          blob: await blobToDataUrl(s.blob)
        })));
      })()
    };
  },

  async importAll(data) {
    const d = await open();
    const tx = d.transaction(['tx', 'shots', 'cats', 'accounts', 'rates', 'kv', 'debts', 'services', 'subs', 'slots', 'sales', 'goals'], 'readwrite');
    for (const t of data.transactions || []) tx.objectStore('tx').put(t);
    for (const c of data.categories || []) tx.objectStore('cats').put(c);
    for (const a of data.accounts || []) tx.objectStore('accounts').put(a);
    for (const r of data.rates || []) tx.objectStore('rates').put(r);
    for (const x of data.debts || []) tx.objectStore('debts').put(x);
    for (const x of data.services || []) tx.objectStore('services').put(x);
    for (const x of data.subs || []) tx.objectStore('subs').put(x);
    for (const x of data.slots || []) tx.objectStore('slots').put(x);
    for (const x of data.sales || []) tx.objectStore('sales').put(x);
    for (const x of data.goals || []) tx.objectStore('goals').put(x);

    for (const s of data.shots || []) {
      const blob = typeof s.blob === 'string' && s.blob.startsWith('data:')
        ? dataUrlToBlob(s.blob)
        : s.blob;
      if (blob) tx.objectStore('shots').put({ ...s, blob });
    }
    for (const [k, v] of Object.entries(data.settings || {})) tx.objectStore('kv').put({ k, v });
    await new Promise((res, rej) => {
      tx.oncomplete = res;
      tx.onerror = () => rej(tx.error);
      tx.onabort = () => rej(tx.error);
    });
    emit({ type: 'import' });
  },

  async wipe() {
    const d = await open();
    const names = ['tx', 'shots', 'rates', 'cats', 'accounts', 'kv', 'debts', 'services', 'subs', 'slots', 'sales', 'goals'];
    const t = d.transaction(names, 'readwrite');
    for (const n of names) t.objectStore(n).clear();
    await new Promise((res, rej) => {
      t.oncomplete = res;
      t.onerror = () => rej(t.error);
    });
    emit({ type: 'wipe' });
  }
};

/** Pide al navegador que no desaloje los datos (eviction de PWA en iOS). */
export async function requestPersistence() {
  try {
    if (!navigator.storage?.persist) return { persisted: false, supported: false };
    const already = await navigator.storage.persisted?.();
    const granted = already || (await navigator.storage.persist());
    const est = await navigator.storage.estimate?.();
    return { persisted: !!granted, supported: true, quota: est?.quota, usage: est?.usage };
  } catch {
    return { persisted: false, supported: false };
  }
}


/* --- base64 para las capturas (el JSON no guarda Blobs) --- */

/** Blob -> data URL. null si el entorno no lo soporta. */
async function blobToDataUrl(blob) {
  if (!blob || typeof blob.size !== 'number') return null;

  // En el navegador se usa FileReader; en Node (pruebas) el arrayBuffer.
  if (typeof FileReader === 'undefined') {
    if (typeof blob.arrayBuffer !== 'function') return null;
    const buf = new Uint8Array(await blob.arrayBuffer());
    let bin = '';
    for (let i = 0; i < buf.length; i++) bin += String.fromCharCode(buf[i]);
    return `data:${blob.type || 'application/octet-stream'};base64,${btoa(bin)}`;
  }

  return new Promise((resolve) => {
    const r = new FileReader();
    r.onload = () => resolve(typeof r.result === 'string' ? r.result : null);
    r.onerror = () => resolve(null);
    r.readAsDataURL(blob);
  });
}

/** data URL -> Blob (sin async: se puede usar dentro de una transacción). */
function dataUrlToBlob(dataUrl) {
  const [head, b64 = ''] = String(dataUrl).split(',');
  const mime = (head.match(/data:([^;]+)/) || [])[1] || 'image/webp';

  if (head.includes('base64')) {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type: mime });
  }

  const bin = decodeURIComponent(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}
