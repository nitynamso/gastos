/* Utilidades de UI: HTML seguro, iconos, toasts, bottom sheets, diálogos. */

import { fmtVes, fmtUsd } from './lib/money.js';

export function esc(str) {
  return String(str ?? '').replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

export function icon(name, cls = '') {
  return `<svg class="ico ${cls}" aria-hidden="true"><use href="#i-${name}"/></svg>`;
}

/**
 * Icono de categoría o cuenta.
 * Acepta un nombre de icono ('food') o, por compatibilidad con datos viejos,
 * un emoji de versiones anteriores que se dibuja como texto.
 */
export function glyph(value, cls = '') {
  if (!value) return '';
  return /^[\w-]+$/.test(value) ? icon(value, cls) : `<span class="${cls}">${esc(value)}</span>`;
}

export function money(cents, currency, opts = {}) {
  return currency === 'USD' ? fmtUsd(cents, opts) : fmtVes(cents, opts);
}

/** "+Bs 1.234,56" / "−Bs 1.234,56" */
export function signedVes(cents) {
  const sign = cents > 0 ? '+' : cents < 0 ? '−' : '';
  return `${sign}${fmtVes(Math.abs(cents))}`;
}

export function haptic(ms = 8) {
  try { navigator.vibrate?.(ms); } catch (_) { /* noop */ }
}

/* ---------- Toast ---------- */
let toastTimer = null;

export function toast(msg, type = 'ok', ms = 2400) {
  const root = document.getElementById('toast-root');
  if (!root) return;
  root.innerHTML = '';
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.innerHTML = `${icon(type === 'warn' ? 'wifi-off' : 'check')}<span>${esc(msg)}</span>`;
  root.appendChild(el);

  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.classList.add('out');
    el.addEventListener('animationend', () => el.remove(), { once: true });
  }, ms);
}

/* ---------- Sheets ---------- */
const openSheets = [];
let pendingPops = 0;   // cierres propios que aún esperan su evento `popstate`

export function openSheet({ title = '', body = '', foot = '', onMount, onClose, dismissible = true }) {
  const root = document.getElementById('sheet-root');
  const wrap = document.createElement('div');

  const scrim = document.createElement('div');
  scrim.className = 'scrim';
  scrim.dataset.open = 'false';

  const sheet = document.createElement('div');
  sheet.className = 'sheet';
  sheet.dataset.open = 'false';
  sheet.setAttribute('role', 'dialog');
  sheet.setAttribute('aria-modal', 'true');
  sheet.innerHTML = `
    <div class="sheet-grab"></div>
    <div class="sheet-head">
      <span class="sheet-title">${esc(title)}</span>
      ${dismissible ? `<button class="icon-btn sm ghost" data-close>${icon('close')}</button>` : ''}
    </div>
    <div class="sheet-body" data-body-holder></div>
    ${foot ? `<div class="sheet-foot">${foot}</div>` : ''}
  `;
  const holder = sheet.querySelector('[data-body-holder]');
  if (typeof body === 'string') holder.innerHTML = body;
  else if (body) holder.appendChild(body);

  wrap.append(scrim, sheet);
  root.appendChild(wrap);
  document.body.style.overflow = 'hidden';

  // Android: el gesto/botón "atrás" debe cerrar la hoja, no salir de la app.
  if (typeof history !== 'undefined' && history.pushState) {
    try { history.pushState({ __cuantoSheet: openSheets.length + 1 }, ''); } catch (_) { /* noop */ }
  }

  // Forzar reflow antes de animar.
  void sheet.offsetHeight;
  requestAnimationFrame(() => {
    scrim.dataset.open = 'true';
    sheet.dataset.open = 'true';
  });

  const api = {
    el: sheet,
    body: holder,
    close: () => close(false),
    closeSilently: () => close(true),
    setTitle(t) { sheet.querySelector('.sheet-title').textContent = t; },
    dismissible
  };

  /** @param {boolean} fromPop true cuando el cierre lo pidió el historial. */
  function close(fromPop) {
    if (api._closed) return;
    api._closed = true;

    if (!fromPop && typeof history !== 'undefined' && history.state?.__cuantoSheet) {
      pendingPops++;
      try { history.back(); } catch (_) { pendingPops = Math.max(0, pendingPops - 1); }
    }

    scrim.dataset.open = 'false';
    sheet.dataset.open = 'false';
    sheet.style.transform = '';
    const i = openSheets.indexOf(api);
    if (i >= 0) openSheets.splice(i, 1);
    setTimeout(() => {
      wrap.remove();
      if (!openSheets.length) document.body.style.overflow = '';
    }, 320);
    onClose?.();
  }

  scrim.addEventListener('click', () => { if (dismissible) close(false); });
  sheet.addEventListener('click', (e) => {
    if (e.target.closest('[data-close]')) close(false);
  });

  /* Arrastrar hacia abajo para cerrar (gesto nativo de Android). */
  let dragY = 0, startY = 0, startT = 0, dragging = false;
  const onDown = (e) => {
    if (!dismissible) return;
    if (e.target.closest('.sheet-head, .sheet-grab') === null) return;
    if (e.target.closest('[data-close]')) return;
    dragging = true;
    startY = e.clientY;
    startT = performance.now();
    dragY = 0;
    sheet.dataset.dragging = 'true';
  };
  const onMove = (e) => {
    if (!dragging) return;
    dragY = Math.max(0, e.clientY - startY);
    sheet.style.transform = `translateY(${dragY}px)`;
    scrim.style.opacity = String(Math.max(0, 1 - dragY / 420));
  };
  const onUp = () => {
    if (!dragging) return;
    dragging = false;
    sheet.dataset.dragging = 'false';
    sheet.style.transform = '';
    scrim.style.opacity = '';
    const speed = dragY / Math.max(1, performance.now() - startT);
    if (dragY > 120 || speed > 0.7) close(false);
  };
  sheet.addEventListener('pointerdown', onDown);
  sheet.addEventListener('pointermove', onMove);
  sheet.addEventListener('pointerup', onUp);
  sheet.addEventListener('pointercancel', onUp);

  openSheets.push(api);
  onMount?.(sheet, api);
  return api;
}

export function closeTopSheet() {
  const top = openSheets[openSheets.length - 1];
  if (top) { top.close(); return true; }
  return false;
}

export function hasSheetOpen() {
  return openSheets.length > 0;
}

if (typeof document !== 'undefined') {
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && openSheets.length) closeTopSheet();
  });

  window.addEventListener('popstate', () => {
    // Los cierres que provocamos nosotros no deben cerrar otra hoja.
    if (pendingPops > 0) { pendingPops--; return; }
    const top = openSheets[openSheets.length - 1];
    if (top) top.closeSilently();
  });
}

/* ---------- Onda táctil (ripple) ---------- */
const RIPPLE_SEL = '.btn, .chip, .key, .tx, .set-row, .tab, .fab, .icon-btn, ' +
  '.seg button, .capture-slot, .amount-cur';

function spawnInk(e) {
  const host = e.target?.closest?.(RIPPLE_SEL);
  if (!host || host.disabled) return;
  const rect = host.getBoundingClientRect();
  if (!rect.width || !rect.height) return;

  const size = Math.max(rect.width, rect.height) * 2.1;
  const ink = document.createElement('span');
  ink.className = 'ink';
  ink.style.width = `${size}px`;
  ink.style.height = `${size}px`;
  ink.style.left = `${e.clientX - rect.left - size / 2}px`;
  ink.style.top = `${e.clientY - rect.top - size / 2}px`;

  host.appendChild(ink);
  ink.addEventListener('animationend', () => ink.remove(), { once: true });
  setTimeout(() => ink.remove(), 800);
}

if (typeof document !== 'undefined') {
  document.addEventListener('pointerdown', spawnInk, { passive: true });
}

/* ---------- Confirmación ---------- */
export function confirmSheet({ title, message, confirm = 'Confirmar', danger = true }) {
  return new Promise((resolve) => {
    let done = false;
    const s = openSheet({
      title,
      body: `<p style="font-size:14px;line-height:1.55;color:var(--text-2);padding:2px 2px 14px">${esc(message)}</p>`,
      foot: `
        <div class="row" style="gap:8px">
          <button class="btn grow" data-no>Cancelar</button>
          <button class="btn grow ${danger ? 'btn-danger' : 'btn-primary'}" data-yes>${esc(confirm)}</button>
        </div>`,
      onMount(holder, api) {
        api.el.querySelector('[data-no]').addEventListener('click', () => { done = true; resolve(false); api.close(); });
        api.el.querySelector('[data-yes]').addEventListener('click', () => { done = true; resolve(true); api.close(); });
      },
      onClose() { if (!done) resolve(false); }
    });
    return s;
  });
}

/* ---------- Persistencia del scroll por pestaña ---------- */
const scrollPos = new Map();
export function saveScroll(key) {
  scrollPos.set(key, window.scrollY);
}
export function restoreScroll(key) {
  const y = scrollPos.get(key);
  if (typeof y === 'number') {
    requestAnimationFrame(() => window.scrollTo({ top: y, behavior: 'instant' }));
  } else {
    window.scrollTo({ top: 0, behavior: 'instant' });
  }
}

/* ---------- Animación de números ---------- */
export function countUp(node, to, render, dur = 620) {
  const from = Number(node.dataset.val || 0);
  node.dataset.val = String(to);
  if (from === to) { node.textContent = render(to); return; }
  const t0 = performance.now();
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduce) { node.textContent = render(to); return; }
  const tick = (now) => {
    const p = Math.min(1, (now - t0) / dur);
    const eased = 1 - Math.pow(1 - p, 3);
    node.textContent = render(Math.round(from + (to - from) * eased));
    if (p < 1) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

/* ---------- Delegación de eventos ---------- */
export function delegate(root, handler) {
  root.addEventListener('click', (e) => {
    const t = e.target.closest('[data-act]');
    if (!t || !root.contains(t)) return;
    handler(t.dataset.act, t, e);
  });
}

export function download(filename, content, type = 'application/json') {
  const blob = content instanceof Blob ? content : new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}
