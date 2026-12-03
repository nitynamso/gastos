/* Arranque, shell y cableado global. */

import { state, init, subscribe, notify } from './store.js';
import { setMount, refresh, go } from './router.js';
import { loadLocal, refresh as refreshRates, subscribe as subscribeRates } from './lib/rates.js';
import { openTxSheet, openTxDetail, openRateSheet } from './sheet.js';
import { db } from './lib/db.js';
import { toast, icon, delegate, closeTopSheet, hasSheetOpen } from './ui.js';

import * as home from './screens/home.js';
import * as moves from './screens/moves.js';
import * as analytics from './screens/analytics.js';
import * as settings from './screens/settings.js';

const SCREENS = { home, moves, analytics, settings };

/** true dentro de Cordova o Capacitor: no hay servidor ni service worker. */
const NATIVE = typeof window !== 'undefined' && !!(window.cordova || window.Capacitor);

const TABS = [
  { id: 'home', label: 'Hoy', icon: 'home' },
  { id: 'moves', label: 'Movs', icon: 'list' },
  { id: 'add', label: '', icon: 'plus' },
  { id: 'analytics', label: 'Análisis', icon: 'chart' },
  { id: 'settings', label: 'Ajustes', icon: 'gear' }
];

const app = document.getElementById('app');
let view = null;
let rendering = false;
let queued = false;

/* ---------- Shell ---------- */

function shell() {
  app.innerHTML = `
    <main id="view" class="view"></main>
    <nav class="tabbar" aria-label="Navegación principal">
      <div class="tabbar-inner">
        ${TABS.map((t) => {
          if (t.id === 'add') {
            return `<button class="fab" data-tab="add" aria-label="Registrar movimiento">${icon('plus')}</button>`;
          }
          const selected = state.tab === t.id;
          return `<button class="tab" data-tab="${t.id}" role="tab" aria-selected="${selected}" aria-label="${t.label}">
            <span class="tab-ind">${icon(t.icon)}</span><span>${t.label}</span>
          </button>`;
        }).join('')}
      </div>
    </nav>
  `;
  view = document.getElementById('view');

  app.querySelector('.tabbar-inner').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-tab]');
    if (!btn) return;
    const id = btn.dataset.tab;
    if (id === 'add') { openTxSheet({ kind: 'expense' }); return; }
    if (id === state.tab) { window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
    go(id);
  });

  // Cualquier toque en la barra resalta la pestaña correcta tras el render.
}

function syncTabbar() {
  app.querySelectorAll('.tab').forEach((b) => {
    b.setAttribute('aria-selected', String(b.dataset.tab === state.tab));
  });
}

/* ---------- Render ---------- */

async function render() {
  if (rendering) { queued = true; return; }
  rendering = true;
  const y = window.scrollY;
  try {
    const mod = SCREENS[state.tab] || home;
    const out = await mod.render();
    view.innerHTML = `<div class="screen">${out.html}</div>`;
    out.after?.(view);
    syncTabbar();
    if (y > 0) window.scrollTo({ top: y, behavior: 'instant' });
  } catch (err) {
    console.error('[render]', err);
    view.innerHTML = `<div class="screen" style="padding-top:60px">
      <div class="empty"><div class="empty-ico">${icon('alert', 'ico-lg')}</div><h3>Algo se rompió</h3>
      <p>${String(err?.message || err)}</p>
      <button class="btn btn-sm" style="margin-top:14px" data-act="hard-reload">Recargar</button></div></div>`;
  } finally {
    rendering = false;
    if (queued) { queued = false; render(); }
  }
}

/* ---------- Acciones globales ---------- */

const actions = {
  go(el) { go(el.dataset.tab); },
  'open-add'() { openTxSheet({ kind: 'expense' }); },
  async 'open-tx'(el) {
    const tx = await db.get('tx', el.dataset.id);
    if (tx) openTxDetail(tx);
  },
  'open-rate'() { openRateSheet(); },
  async 'refresh-rates'() {
    toast('Buscando tasas…', 'ok', 1200);
    await refreshRates({ force: true });
    if (navigator.onLine) toast('Tasas actualizadas');
  },
  'open-cats'() { settings.openCategoriesSheet(); },
  'open-accounts'() { settings.openAccountsSheet(); },
  'export-json'() { settings.exportJson(); },
  'export-csv'() { settings.exportCsv(); },
  'import'() { document.querySelector('[data-file]')?.click(); },
  async wipe() {
    const ok = await import('./ui.js').then(({ confirmSheet }) => confirmSheet({
      title: '¿Borrar todo?',
      message: 'Se eliminarán todos tus movimientos, capturas y ajustes de este dispositivo. Descarga un respaldo antes si te importa.',
      confirm: 'Borrar todo'
    }));
    if (!ok) return;
    await db.wipe();
    location.reload();
  },
  'hard-reload'() { location.reload(); }
};

delegate(document.body, async (act, el) => {
  const fn = actions[act];
  if (!fn) return;
  try { await fn(el); }
  catch (err) { console.error(act, err); toast(err?.message || 'No se pudo completar', 'warn'); }
});

/* ---------- Eventos del sistema ---------- */

window.addEventListener('online', () => {
  state.online = true;
  notify('online');
  toast('Volviste a estar en línea');
  refreshRates({ force: true });
});
window.addEventListener('offline', () => {
  state.online = false;
  notify('offline');
});

subscribe(() => { if (state.ready && view) render(); });
subscribeRates(() => { if (state.ready && view) notify('rates'); });

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') refreshRates().catch(() => {});
});

// Atajos de teclado (desktop).
document.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const tag = document.activeElement?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
  if (e.key === 'Escape') { closeTopSheet(); return; }
  if (hasSheetOpen()) return;
  if (e.key === 'n' || e.key === 'N' || e.key === '+') { e.preventDefault(); openTxSheet({ kind: 'expense' }); }
  if (e.key === '1') go('home');
  if (e.key === '2') go('moves');
  if (e.key === '3') go('analytics');
  if (e.key === '4') go('settings');
});

/* ---------- Boot ---------- */

async function boot() {
  try {
    await init();
  } catch (err) {
    console.error('[init]', err);
    window.__cuantoReady = true;
    app.innerHTML = `<div class="screen" style="padding-top:50px"><div class="empty">
      <div class="empty-ico">${icon('alert', 'ico-lg')}</div><h3>No se pudo abrir la base local</h3>
      <p>${String(err?.message || err)}</p></div></div>`;
    return;
  }

  shell();
  setMount(async () => { await render(); });

  // Tasas: primero lo local (instantáneo), luego la red en segundo plano.
  await loadLocal();
  await render();

  // A partir de aquí la pantalla de arranque ya no debe reaparecer.
  window.__cuantoReady = true;

  const bootEl = document.getElementById('boot');
  if (bootEl) {
    requestAnimationFrame(() => { bootEl.hidden = true; });
    setTimeout(() => bootEl.remove(), 900);
  }

  refreshRates().catch(() => {});

  // Acciones directas desde el manifiesto (?action=).
  const params = new URLSearchParams(location.search);
  const action = params.get('action');
  if (action === 'expense' || action === 'income') {
    setTimeout(() => openTxSheet({ kind: action }), 260);
    history.replaceState(null, '', location.pathname);
  }

  // Respiro para que la primera pintura no compita con el SW.
  bridgeNative();
  registerSW();
}

function registerSW() {
  // En una app nativa los archivos ya vienen empaquetados: sobra el SW.
  if (NATIVE) return;
  if (!('serviceWorker' in navigator)) return;
  if (!location.protocol.startsWith('http')) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').catch((err) => {
      console.warn('[sw] no registrado', err);
    });
  });
}

/** Puente con el contenedor nativo (Cordova/Capacitor). */
function bridgeNative() {
  if (!NATIVE) return;

  // Botón/gesto atrás de Android: cierra la hoja, vuelve a Hoy, o sale.
  document.addEventListener('backbutton', () => {
    if (hasSheetOpen()) { closeTopSheet(); return; }
    if (state.tab !== 'home') { go('home'); return; }
    navigator.app?.exitApp?.();
  }, false);

  // Al volver del segundo plano, refresca la tasa si toca.
  document.addEventListener('resume', () => {
    refreshRates().catch(() => {});
  }, false);
}

boot().catch((err) => {
  console.error('[boot]', err);
  if (window.__cuantoBootError) {
    window.__cuantoBootError(err?.message || String(err));
  }
});
