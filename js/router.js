/* Router mínimo: pestañas, re-render y navegación. */

import { state } from './store.js';

let mount = null;

export function setMount(fn) { mount = fn; }

export function refresh() {
  if (mount) mount();
}

export function go(tab, opts = {}) {
  if (!['home', 'moves', 'debts', 'analytics', 'settings', 'services'].includes(tab)) return;
  state.tab = tab;
  refresh();
  if (!opts.keepScroll) window.scrollTo({ top: 0, behavior: 'instant' });
}

export function currentTab() { return state.tab; }
