/* Arneses mínimos para correr la app en Node: IndexedDB en memoria y un DOM
   de mentira. Sirven para probar el arranque completo (main.js), que es donde
   un import roto deja la pantalla congelada en el logo. */

/* ---------------- IndexedDB ---------------- */

const registry = new Map();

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
  put(value) { this.data.set(this._key(value), value); return req(this._key(value)); }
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
        else if (range) out = out.filter((v) => {
          const k = v[idx.keyPath];
          return k >= range.lower && k <= range.upper;
        });
        out.sort((a, b) => String(a[idx.keyPath]).localeCompare(String(b[idx.keyPath])));
        return req(out);
      }
    };
  }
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
      transaction() {
        const t = {
          oncomplete: null, onerror: null, onabort: null,
          objectStore: (n) => {
            if (!entry.stores.has(n)) throw new Error(`store inexistente: ${n}`);
            return entry.stores.get(n).store;
          }
        };
        // `db.bulkPut` e `importAll` esperan el evento `complete`.
        setTimeout(() => t.oncomplete?.(), 10);
        return t;
      }
    };

    r.result = db;
    r.transaction = db.transaction();

    if (version > oldVersion) {
      entry.version = version;
      r.onupgradeneeded?.({ oldVersion, newVersion: version });
    }
    setTimeout(() => r.onsuccess?.(), 1);
  }, 0);

  return r;
}

export function installIndexedDB() {
  globalThis.indexedDB = { open: openFake, deleteDatabase: () => req(undefined) };
  globalThis.IDBKeyRange = {
    bound: (lower, upper) => ({ lower, upper }),
    only: (only) => ({ only })
  };
}

/* ---------------- DOM ---------------- */

const noop = () => {};

function makeEl(tag = 'div') {
  return {
    tagName: String(tag).toUpperCase(),
    children: [],
    style: {},
    dataset: {},
    _html: '',
    textContent: '',
    hidden: false,
    disabled: false,
    offsetHeight: 0,
    classList: { add: noop, remove: noop, toggle: noop, contains: () => false },
    set innerHTML(v) { this._html = String(v); },
    get innerHTML() { return this._html; },
    addEventListener: noop,
    removeEventListener: noop,
    appendChild(c) { this.children.push(c); return c; },
    append(...cs) { this.children.push(...cs); },
    remove: noop,
    setAttribute: noop,
    getAttribute: () => null,
    closest: () => null,
    focus: noop,
    click: noop,
    scrollTo: noop,
    getBoundingClientRect: () => ({ width: 360, height: 640, top: 0, left: 0, right: 360, bottom: 640 }),
    querySelector: () => makeEl(),
    querySelectorAll: () => []
  };
}

export function installDOM() {
  const byId = new Map();

  globalThis.document = {
    documentElement: makeEl('html'),
    body: makeEl('body'),
    head: makeEl('head'),
    baseURI: 'http://localhost:5173/',
    getElementById: (id) => {
      if (!byId.has(id)) byId.set(id, makeEl('div'));
      return byId.get(id);
    },
    createElement: (t) => makeEl(t),
    createTextNode: (t) => ({ text: t }),
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener: noop,
    removeEventListener: noop
  };

  globalThis.window = {
    addEventListener: noop,
    removeEventListener: noop,
    matchMedia: () => ({ matches: false, addEventListener: noop }),
    scrollTo: noop,
    scrollY: 0,
    innerWidth: 390,
    innerHeight: 844
  };

  globalThis.matchMedia = globalThis.window.matchMedia;
  globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 0);
  globalThis.cancelAnimationFrame = (id) => clearTimeout(id);

  globalThis.location = {
    search: '', pathname: '/', protocol: 'http:', host: 'localhost:5173',
    href: 'http://localhost:5173/', reload: noop
  };

  globalThis.history = {
    state: null,
    pushState(s) { this.state = s; },
    replaceState() {},
    back() {}
  };

  Object.defineProperty(globalThis, 'navigator', {
    value: { onLine: true, vibrate: noop, language: 'es-VE', userAgent: 'node-test' },
    configurable: true,
    writable: true
  });

  globalThis.addEventListener = noop;
  globalThis.removeEventListener = noop;
}
