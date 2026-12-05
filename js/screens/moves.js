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

  // Cuando hay búsqueda, se mira TODO el historial, no solo el mes abierto:
  // buscar algo de marzo teniendo abril en pantalla no servía de nada.
  const buscando = ui.q.trim().length > 0;
  const all = buscando
    ? await db.listTx({ start: '2000-01-01', end: todayKey(tz) })
    : await db.listTx({ start, end });

  const filtered = filterList(all);

  const totals = sum(all);
  const shown = sum(filtered);

  const groups = groupByDay(filtered);
  const isCurrentMonth = ui.month === monthKeyOf(todayKey(tz));
  const netUsd = totals.incomeUsd - totals.expenseUsd;

  // El subtítulo acompaña al filtro: si mirás ingresos, habla de ingresos.
  const scope = ui.kind === 'income'
    ? `${fmtVes(totals.incomeVes)} en ingresos · ${fmtUsd(totals.incomeUsd)}`
    : ui.kind === 'expense'
      ? `${fmtVes(totals.expenseVes)} en gastos · ${fmtUsd(totals.expenseUsd)}`
      : `${fmtVes(totals.expenseVes)} en gastos`;

  return {
    html: `
      <header class="topbar">
        <div>
          <h1>Movimientos</h1>
          <div class="sub">${buscando ? `Buscando en todo el historial: «${esc(ui.q.trim())}»` : scope}</div>
        </div>
        <div class="top-actions">
          <button class="icon-btn" data-act="goto-month" data-dir="-1" aria-label="Mes anterior">${icon('back')}</button>
          <button class="icon-btn" data-act="goto-month" data-dir="1" aria-label="Mes siguiente" ${isCurrentMonth ? 'disabled style="opacity:.35"' : ''}>${icon('chevron')}</button>
        </div>
      </header>

      <div class="card pad" style="display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 14px">
        <div>
          <div style="font-size:14px;font-weight:680;letter-spacing:-.02em">${buscando ? 'Resultados' : esc(monthName(ui.month))}</div>
          <div class="dim" style="font-size:11.5px;margin-top:2px">${buscando ? `${filtered.length} de ${totals.count}` : totals.count} movimiento${totals.count === 1 ? '' : 's'}</div>
        </div>
        <div style="text-align:right">
          <div class="num" style="font-size:16px;font-weight:700;color:${totals.netVes >= 0 ? 'var(--income)' : 'var(--text)'}">${signedVes(totals.netVes)}</div>
          <div class="dim num" style="font-size:11px">${fmtUsd(netUsd)} · neto</div>
        </div>
      </div>

      <div style="position:relative;margin-top:12px">
        <input class="input" data-q placeholder="Buscar en todo: nota, categoría, monto" value="${esc(ui.q)}"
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
        const antes = ui.q.trim().length > 0;
        ui.q = q.value;
        const ahora = ui.q.trim().length > 0;

        clearTimeout(ui._t);

        // Al empezar o terminar de buscar cambia el conjunto de datos (mes o
        // todo el historial), así que hace falta repintar la pantalla entera.
        if (antes !== ahora) { ui._t = setTimeout(refresh, 90); return; }

        ui._t = setTimeout(repaint, 90);
      });
      q.addEventListener('keydown', (e) => { if (e.key === 'Escape') { q.value = ''; ui.q = ''; refresh(); } });

      root.querySelectorAll('[data-kind]').forEach((btn) => {
        btn.addEventListener('click', () => {
          ui.kind = btn.dataset.kind;
          // El subtítulo y el resumen dependen del filtro: se repinta la
          // pantalla entera (la búsqueda sí basta con repintar la lista).
          refresh();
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
    const a = account(tx.accountId);
    // Busca en la nota, la categoría, la cuenta y también en los montos.
    const texto = `${tx.note || ''} ${c.name} ${a?.name || ''} ${tx.amountVes} ${tx.amountUsd}`.toLowerCase();
    if (texto.includes(q)) return true;

    // "1370" o "1370,00" encuentran Bs 1.370,00
    const soloNum = q.replace(/[^\d,.]/g, '');
    if (soloNum.length >= 2) {
      const normal = soloNum.replace(/\./g, '').replace(',', '.');
      const enBs = String((tx.amountVes / 100).toFixed(2));
      const enUsd = String((tx.amountUsd / 100).toFixed(2));
      if (enBs.startsWith(normal) || enUsd.startsWith(normal)) return true;
    }

    return false;
  });
}

function paint(groups, filtered, shown) {
  if (!filtered.length) {
    return `<div class="card pad empty">
      <div class="empty-ico">${icon('search', 'ico-lg')}</div>
      <h3>Sin movimientos</h3>
      <p>${ui.q ? `No encontramos nada con «${esc(ui.q)}» en todo el historial.` : 'En este mes todavía no registras nada.'}</p>
    </div>`;
  }

  const rows = groups.map(([day, list]) => {
    const t = sum(list);
    const net = t.incomeVes - t.expenseVes;
    const netD = t.incomeUsd - t.expenseUsd;
    return `
      <div class="tx-day">
        <span class="d">${esc(relativeDay(day))} <span class="dim" style="font-weight:600">· ${esc(weekdayOf(day, true))}</span></span>
        <span class="t num ${net > 0 ? 'amt-in' : ''}">${net !== 0 ? `${signedVes(net)} <span class="dim" style="font-weight:600">${fmtUsd(netD)}</span>` : ''}</span>
      </div>
      ${list.map(txRow).join('')}`;
  }).join('');

  // El resumen siempre muestra gastos e ingresos por separado, en Bs y en $.
  const hasExp = shown.expenseVes > 0 || shown.expenseUsd > 0;
  const hasInc = shown.incomeVes > 0 || shown.incomeUsd > 0;

  const summary = (hasExp || hasInc) ? `
    <div class="sum-row">
      ${hasExp ? `<div class="sum-col">
        <span class="k">Gastos</span>
        <b class="num amt-out">${fmtVes(shown.expenseVes)}</b>
        <i class="num">${fmtUsd(shown.expenseUsd)}</i>
      </div>` : ''}
      ${hasInc ? `<div class="sum-col">
        <span class="k">Ingresos</span>
        <b class="num amt-in">${fmtVes(shown.incomeVes)}</b>
        <i class="num">${fmtUsd(shown.incomeUsd)}</i>
      </div>` : ''}
    </div>` : '';

  return `<div class="tx-list">${rows}</div>
    ${summary}
    <div style="padding:12px 4px 0;font-size:11.5px;color:var(--text-3);font-weight:600">
      ${filtered.length} movimiento${filtered.length === 1 ? '' : 's'}${ui.kind === 'all' ? '' : ui.kind === 'income' ? ' de ingreso' : ' de gasto'}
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
