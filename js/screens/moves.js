/* Movimientos: lista completa con búsqueda, filtros y navegación por mes. */

import { state, sum, groupByDay, cat, account } from '../store.js';
import { db } from '../lib/db.js';
import { todayKey, monthKeyOf, monthName, monthRange, relativeDay, weekdayOf, addMonths } from '../lib/dates.js';
import { fmtVes, fmtUsd } from '../lib/money.js';
import { esc, icon, glyph, signedVes } from '../ui.js';
import { refresh } from '../router.js';

const ui = { month: null, kind: 'all', q: '' };

export function setMonth(m) { ui.month = m; }

export async function render() {
  const tz = state.settings.tz;
  if (!ui.month) ui.month = monthKeyOf(todayKey(tz));
  const [start, end] = monthRange(ui.month);
  const all = await db.listTx({ start, end });
  const filtered = filterList(all);

  const totals = sum(all);
  const shown = sum(filtered);

  const groups = groupByDay(filtered);
  const isCurrentMonth = ui.month === monthKeyOf(todayKey(tz));

  return {
    html: `
      <header class="topbar">
        <div>
          <h1>Movimientos</h1>
          <div class="sub">${fmtVes(totals.expenseVes)} en gastos · ${fmtUsd(totals.expenseUsd)}</div>
        </div>
        <div class="top-actions">
          <button class="icon-btn" data-act="goto-month" data-dir="-1" aria-label="Mes anterior">${icon('back')}</button>
          <button class="icon-btn" data-act="goto-month" data-dir="1" aria-label="Mes siguiente" ${isCurrentMonth ? 'disabled style="opacity:.35"' : ''}>${icon('chevron')}</button>
        </div>
      </header>

      <div class="card pad" style="display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 14px">
        <div>
          <div style="font-size:14px;font-weight:680;letter-spacing:-.02em">${esc(monthName(ui.month))}</div>
          <div class="dim" style="font-size:11.5px;margin-top:2px">${totals.count} movimiento${totals.count === 1 ? '' : 's'}</div>
        </div>
        <div style="text-align:right">
          <div class="num" style="font-size:16px;font-weight:700;color:${totals.netVes >= 0 ? 'var(--income)' : 'var(--text)'}">${signedVes(totals.netVes)}</div>
          <div class="dim" style="font-size:11px">neto</div>
        </div>
      </div>

      <div style="position:relative;margin-top:12px">
        <input class="input" data-q placeholder="Buscar por nota o categoría" value="${esc(ui.q)}"
               style="padding-left:40px" autocomplete="off" enterkeyhint="search" />
        <span style="position:absolute;left:13px;top:50%;transform:translateY(-50%);color:var(--text-3);display:flex">
          ${icon('search')}
        </span>
      </div>

      <div class="seg" style="margin-top:10px">
        <button data-kind="all" aria-selected="${ui.kind === 'all'}">Todos</button>
        <button data-kind="expense" aria-selected="${ui.kind === 'expense'}">Gastos</button>
        <button data-kind="income" aria-selected="${ui.kind === 'income'}">Ingresos</button>
      </div>

      <div data-list style="margin-top:14px">
        ${paint(groups, filtered, shown)}
      </div>
      <div style="height:8px"></div>
    `,
    after(root) {
      const q = root.querySelector('[data-q]');
      const list = root.querySelector('[data-list]');

      const repaint = () => {
        const f = filterList(all);
        const s = sum(f);
        list.innerHTML = paint(groupByDay(f), f, s);
      };

      q.addEventListener('input', () => {
        ui.q = q.value;
        clearTimeout(ui._t);
        ui._t = setTimeout(repaint, 90);
      });
      q.addEventListener('keydown', (e) => { if (e.key === 'Escape') { q.value = ''; ui.q = ''; repaint(); } });

      root.querySelectorAll('[data-kind]').forEach((btn) => {
        btn.addEventListener('click', () => {
          ui.kind = btn.dataset.kind;
          root.querySelectorAll('[data-kind]').forEach((b) => b.setAttribute('aria-selected', String(b === btn)));
          repaint();
        });
      });

      root.querySelectorAll('[data-act="goto-month"]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const dir = Number(btn.dataset.dir);
          ui.month = monthKeyOf(addMonths(`${ui.month}-01`, dir));
          refresh();
        });
      });
    }
  };
}

function filterList(list) {
  const q = ui.q.trim().toLowerCase();
  return list.filter((tx) => {
    if (ui.kind !== 'all' && tx.kind !== ui.kind) return false;
    if (!q) return true;
    const c = cat(tx.categoryId);
    return `${tx.note} ${c.name} ${tx.amountVes}`.toLowerCase().includes(q);
  });
}

function paint(groups, filtered, shown) {
  if (!filtered.length) {
    return `<div class="card pad empty">
      <div class="empty-ico">${icon('search', 'ico-lg')}</div>
      <h3>Sin movimientos</h3>
      <p>${ui.q ? `No encontramos nada con «${esc(ui.q)}».` : 'En este mes todavía no registras nada.'}</p>
    </div>`;
  }

  const rows = groups.map(([day, list]) => {
    const t = sum(list);
    const net = t.incomeVes - t.expenseVes;
    return `
      <div class="tx-day">
        <span class="d">${esc(relativeDay(day))} <span class="dim" style="font-weight:600">· ${esc(weekdayOf(day, true))}</span></span>
        <span class="t num ${net > 0 ? 'amt-in' : ''}">${net !== 0 ? signedVes(net) : ''}</span>
      </div>
      ${list.map(txRow).join('')}`;
  }).join('');

  return `<div class="tx-list">${rows}</div>
    <div class="between" style="padding:14px 4px 0;font-size:12px;color:var(--text-3);font-weight:600">
      <span>${filtered.length} movimiento${filtered.length === 1 ? '' : 's'}</span>
      <span class="num">${fmtVes(shown.expenseVes)} · ${fmtUsd(shown.expenseUsd)}</span>
    </div>`;
}

function txRow(tx) {
  const c = cat(tx.categoryId);
  const a = account(tx.accountId);
  const isIn = tx.kind === 'income';
  return `
    <button class="tx" data-act="open-tx" data-id="${esc(tx.id)}">
      <span class="tx-ico" style="background:${c.color}1a;border-color:${c.color}33">${glyph(c.icon)}</span>
      <span class="tx-main">
        <span class="tx-cat">${esc(c.name)}${tx.hasShot ? ` <span style="opacity:.55;display:inline-flex;vertical-align:-2px">${icon('camera', 'ico-sm')}</span>` : ''}</span>
        <span class="tx-meta">${esc(tx.note || a.name)}</span>
      </span>
      <span class="tx-amt">
        <span class="a ${isIn ? 'amt-in' : 'amt-out'}">${isIn ? '+' : '−'}${fmtVes(tx.amountVes)}</span>
        <span class="b">${fmtUsd(tx.amountUsd)}</span>
      </span>
    </button>`;
}
