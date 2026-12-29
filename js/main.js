/* Arranque, shell y cableado global. */

import { state, init, subscribe, notify, getDebt, saveSettings, listDebts, listSubs, listSales, listGoals } from './store.js';
import { setMount, refresh, go } from './router.js';
import { loadLocal, refresh as refreshRates, subscribe as subscribeRates } from './lib/rates.js';
import { syncAllReminders, onReminderTap, REMINDER_TIME } from './lib/reminders.js';
import { weeklyMessage } from './lib/weekly.js';
import { todayKey, startOfWeek } from './lib/dates.js';
import { openTxSheet, openTxDetail, openRateSheet, openDebtSheet, openDebtDetail, openServiceSheet, openSubSheet, openSlotSheet, openGoalSheet, openGoalDetail, openCloudSheet } from './sheet.js';
import { db } from './lib/db.js';
import { toast, icon, delegate, closeTopSheet, hasSheetOpen, confirmSheet } from './ui.js';
import { getKey, testConnection, clearKey } from './lib/ai.js';
import { clearRules } from './lib/learn.js';
import { checkForUpdate, openDownload } from './lib/update.js';
import { getSession, uploadBackup, canUploadNow } from './lib/cloud.js';
import { fmtMoney } from './lib/money.js';
import { BUILD } from './lib/build.js';

import * as home from './screens/home.js';
import * as moves from './screens/moves.js';
import * as debts from './screens/debts.js';
import * as analytics from './screens/analytics.js';
import * as services from './screens/services.js';
import * as settings from './screens/settings.js';

const SCREENS = { home, moves, debts, analytics, settings };
if (BUILD.services) SCREENS.services = services;

/** true dentro de Cordova o Capacitor: no hay servidor ni service worker. */
const NATIVE = typeof window !== 'undefined' && !!(window.cordova || window.Capacitor);

// Cuatro secciones + el botón de agregar en el centro (5 ranuras: el FAB cae
// justo en la columna del medio). Ajustes ya no es pestaña: se entra por el
// engranaje del encabezado de Hoy.
// Cinco ranuras con el botón de agregar al medio. En el canal personal la
// cuarta es Servicios (lo que usa todos los días) y Análisis se entra desde
// Hoy; en el público no existe Servicios, así que queda Análisis.
const TAB_DEUDAS = { id: 'debts', label: 'Deudas', icon: 'debt' };
const TAB_ANALISIS = { id: 'analytics', label: 'Análisis', icon: 'chart' };
const TAB_SERVICIOS = { id: 'services', label: 'Servicios', icon: 'tv' };

const TABS = [
  { id: 'home', label: 'Hoy', icon: 'home' },
  { id: 'moves', label: 'Movs', icon: 'list' },
  { id: 'add', label: '', icon: 'plus' },
  BUILD.services ? TAB_SERVICIOS : TAB_DEUDAS,
  BUILD.services ? TAB_DEUDAS : TAB_ANALISIS
];

const app = document.getElementById('app');
let view = null;
let rendering = false;
let queued = false;

/* ---------- Shell ---------- */

/**
 * El botón + es contextual: registra lo que corresponde a la pantalla abierta.
 * En Deudas anota una deuda (o "me deben" si estás mirando ese lado); en
 * Servicios abre un servicio nuevo; en el resto, un movimiento.
 */
function openAddForTab() {
  if (state.tab === 'debts') {
    openDebtSheet({ dir: state.settings.debtsView === 'owed' ? 'owed' : 'owe' });
    return;
  }
  if (state.tab === 'services' && BUILD.services) {
    openServiceSheet();
    return;
  }
  openTxSheet({ kind: 'expense' });
}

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
    if (id === 'add') { openAddForTab(); return; }
    if (id === state.tab) { window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
    go(id);
  });

  // Cualquier toque en la barra resalta la pestaña correcta tras el render.
  window.addEventListener('scroll', () => {
    const bar = app.querySelector('.topbar');
    if (bar) bar.classList.toggle('is-stuck', window.scrollY > 4);
  }, { passive: true });
}

function syncTabbar() {
  app.querySelectorAll('.tab').forEach((b) => {
    b.setAttribute('aria-selected', String(b.dataset.tab === state.tab));
  });

  // El + cambia de nombre según la pantalla: se dice lo que va a hacer.
  const fab = app.querySelector('.fab');
  if (fab) {
    const que = state.tab === 'debts'
      ? (state.settings.debtsView === 'owed' ? 'Anotar que me deben' : 'Anotar una deuda')
      : state.tab === 'services' && BUILD.services
        ? 'Nuevo servicio'
        : 'Registrar movimiento';
    fab.setAttribute('aria-label', que);
  }

  // La barra de arriba marca el borde cuando el contenido pasa por debajo.
  const bar = app.querySelector('.topbar');
  if (bar) bar.classList.toggle('is-stuck', window.scrollY > 4);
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

/* ---------- Actualizador ---------- */

/** Consulta si hay versión nueva. Sin `force` la librería no golpea más de 1 vez al día. */
async function checkUpdates({ force = false } = {}) {
  const url = state.settings.updateUrl;
  if (!url) { state.update = null; return null; }

  const res = await checkForUpdate(url, { force });
  if (res.ok) {
    state.update = res;
    notify('update');
  }
  return res;
}

/* ---------- Recordatorios ---------- */
let reminderTimer = null;

/** Texto del resumen semanal con los números de ahora (o null si no hay nada). */
async function buildWeekly() {
  if (!state.settings.weeklySummaryEnabled) return null;
  const today = todayKey(state.settings.tz);
  const list = await db.listTx({ start: startOfWeek(today), end: today });
  return weeklyMessage(list, { today, cats: state.cats });
}

/** Reprograma todo (diario + deudas + resumen) con un respiro, sin encadenar. */
function syncRemindersSoon(delay = 600) {
  clearTimeout(reminderTimer);
  reminderTimer = setTimeout(async () => {
    try {
      const [debts, weekly] = await Promise.all([listDebts(), buildWeekly()]);
      const ventas = BUILD.services ? await ventasParaAviso() : [];
      await syncAllReminders(state.settings, debts, weekly, ventas);
    } catch (err) {
      console.warn('[reminders]', err);
    }
  }, delay);
}

/** Lo que necesita el aviso de cada pantalla vendida. */
async function ventasParaAviso() {
  const ventas = (await listSales()).filter((s) => s.status === 'active');
  return ventas.map((s) => ({
    id: s.id,
    cliente: s.client,
    dueDate: s.dueDate,
    servicio: (state.services || []).find((x) => x.id === s.serviceId)?.name || '',
    precio: fmtMoney(s.priceCents, s.currency)
  }));
}

/* ---------- Acciones globales ---------- */

const actions = {
  go(el) { go(el.dataset.tab); },
  // El botón + hace lo que corresponde a la pantalla donde estás.
  'open-add'() { openAddForTab(); },
  async 'open-tx'(el) {
    const tx = await db.get('tx', el.dataset.id);
    if (tx) openTxDetail(tx);
  },
  'new-debt'() { openDebtSheet(); },

  'new-goal'() { openGoalSheet(); },
  'open-cloud'() { openCloudSheet(); },
  async 'open-goal'(el) {
    const goals = await listGoals();
    const g = goals.find((x) => x.id === el.dataset.id);
    if (g) openGoalDetail(g);
  },

  async 'check-update'() {
    const res = await checkUpdates({ force: true });
    if (!res) { toast('Poné la dirección del actualizador', 'warn'); return; }
    if (!res.ok) { toast(`No pude comprobar: ${res.reason}`, 'warn'); return; }
    toast(res.hasUpdate ? `Hay una versión nueva: ${res.latest}` : 'Ya estás en la última');
    refresh();
  },

  'do-update'() {
    const url = state.update?.apkUrl;
    if (!url) { toast('No sé de dónde descargar', 'warn'); return; }
    openDownload(url);
    toast('Descargando el APK en el navegador…');
  },

  // Servicios: las pantallas que vendo.
  'go-services'() { if (BUILD.services) go('services'); },
  'go-analytics'() { go('analytics'); },
  'go-home'() { go('home'); },
  'new-service'() { if (BUILD.services) openServiceSheet(); },
  'new-sub'(el) { if (BUILD.services) openSubSheet({ serviceId: el.dataset.service }); },
  async 'open-sub'(el) {
    const sub = (await listSubs()).find((s) => s.id === el.dataset.id);
    if (sub) openSubSheet({ sub });
  },
  // Acordeon de la cuenta: abre y cierra sin recargar la pantalla.
  'toggle-sub'(el) {
    const card = el.closest('.acct');
    const body = card?.querySelector('[data-body]');
    if (!body) return;

    const abrir = body.hidden;
    body.hidden = !abrir;
    el.setAttribute('aria-expanded', String(abrir));
    card.classList.toggle('is-open', abrir);
  },
  'open-slot'(el) { if (BUILD.services) openSlotSheet({ slotId: el.dataset.id }); },

  // El switch "Debo / Me deben" de la pantalla de Deudas.
  'set-debts-view'(el) {
    debts.setView(el.dataset.val).then(() => refresh());
  },
  async 'open-debt'(el) {
    const debt = await getDebt(el.dataset.id);
    if (debt) openDebtDetail(debt);
  },
  'open-rate'() { openRateSheet(); },

  async 'toggle-reminder'() {
    const next = !state.settings.reminderEnabled;
    await saveSettings({ reminderEnabled: next });

    const res = await syncAllReminders(state.settings, await listDebts());
    if (!next) { toast('Recordatorio apagado'); return; }
    if (res.ok) toast(`Listo · todos los días a las ${REMINDER_TIME}`);
    else if (res.reason === 'unsupported') toast('Las notificaciones solo funcionan en la app instalada', 'warn');
    else toast(`No se pudo programar (${res.reason})`, 'warn');
  },

  async 'toggle-debt-reminder'() {
    const next = !state.settings.debtRemindersEnabled;
    await saveSettings({ debtRemindersEnabled: next });

    const res = await syncAllReminders(state.settings, await listDebts());
    if (!next) { toast('Aviso de deudas apagado'); return; }
    if (res.ok) toast('Listo · te aviso el día antes de cada deuda');
    else if (res.reason === 'unsupported') toast('Las notificaciones solo funcionan en la app instalada', 'warn');
    else toast(`No se pudo programar (${res.reason})`, 'warn');
  },

  async 'test-ai'() {
    const key = await getKey();
    if (!key) { toast('Primero pegá tu API key', 'warn'); return; }

    toast('Probando…', 'ok', 1000);
    const res = await testConnection(key);
    if (res.ok) toast(`Conectado con DeepSeek${res.models?.length ? ` · ${res.models.length} modelos` : ''}`);
    else toast(`No funcionó: ${res.error}`, 'warn');
  },

  async 'clear-ai-key'() {
    const ok = await confirmSheet({
      title: '¿Borrar la clave?',
      message: 'Este teléfono deja de usar la IA para ordenar recibos. Podés volver a pegarla cuando quieras.',
      confirm: 'Borrar clave'
    });
    if (!ok) return;
    await clearKey();
    toast('Clave borrada');
    refresh();
  },

  async 'clear-rules'() {
    const ok = await confirmSheet({
      title: '¿Olvidar lo aprendido?',
      message: 'Se borran las reglas que salieron de tus correcciones. La próxima vez que escanees un recibo, el modelo va a decidir de cero.',
      confirm: 'Borrar reglas'
    });
    if (!ok) return;
    await clearRules();
    toast('Reglas borradas');
    refresh();
  },

  async 'toggle-weekly-summary'() {    const next = !state.settings.weeklySummaryEnabled;
    await saveSettings({ weeklySummaryEnabled: next });

    if (!next) {
      await syncAllReminders(state.settings, await listDebts(), null);
      toast('Resumen semanal apagado');
      return;
    }

    const weekly = await buildWeekly();
    const res = await syncAllReminders(state.settings, await listDebts(), weekly);
    if (!res.ok && res.reason === 'unsupported') toast('Las notificaciones solo funcionan en la app instalada', 'warn');
    else if (!weekly) toast('Activado · el domingo te cuento la semana');
    else toast('Listo · el domingo al mediodía');
  },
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

function cloudUploadSoon(delay = 5000) {
  clearTimeout(cloudTimer);
  cloudTimer = setTimeout(async () => {
    try {
      const sesion = await getSession();
      if (!sesion.token) return;
      if (!canUploadNow()) return;      // solo por Wi-Fi
      await uploadBackup(state.settings);
    } catch (err) {
      console.warn('[cloud]', err);
    }
  }, delay);
}
let cloudTimer = null;

subscribe((reason) => {
  if (state.ready && view) render();
  if (['tx', 'debts', 'goals', 'subs', 'settings'].includes(reason)) cloudUploadSoon();
  // Los ajustes y las deudas cambian lo que hay que avisar.
  if (reason === 'debts' || reason === 'settings') syncRemindersSoon();
});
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
  if (e.key === '3') go('debts');
  if (e.key === '4') go('analytics');
  if (e.key === 's' || e.key === 'S') go('settings');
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

  // Recordatorio diario: se reprograma en cada arranque porque Android borra
  // las alarmas cuando se reinicia el teléfono.
  syncRemindersSoon(1200);

  // Actualizador: no bloquea el arranque y no consulta más de una vez al día.
  if (state.settings.updateUrl) {
    setTimeout(() => { checkUpdates().catch(() => {}); }, 2500);
  }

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

  // Tocar el recordatorio abre el registro (o las deudas, si es su aviso).
  onReminderTap((action) => {
    if (action === 'add') openTxSheet({ kind: 'expense' });
    else if (action === 'debts') go('debts');
    else if (action === 'analytics') go('analytics');
    else if (action === 'services' && BUILD.services) go('services');
  });

  // Botón/gesto atrás de Android: cierra la hoja, vuelve a Hoy, o sale.
  document.addEventListener('backbutton', () => {
    if (hasSheetOpen()) { closeTopSheet(); return; }
    if (state.tab !== 'home') { go('home'); return; }
    navigator.app?.exitApp?.();
  }, false);

  // Al volver del segundo plano, refresca la tasa si toca y re-arma los avisos.
  document.addEventListener('resume', () => {
    refreshRates().catch(() => {});
    syncRemindersSoon(300);
  }, false);
}

boot().catch((err) => {
  console.error('[boot]', err);
  if (window.__cuantoBootError) {
    window.__cuantoBootError(err?.message || String(err));
  }
});
