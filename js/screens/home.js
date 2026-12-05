/* Pantalla Hoy: el pulso del mes en una sola vista. */

import { state, sum, groupByDay, cat, impliedRate, saveSettings } from '../store.js';
import { db } from '../lib/db.js';
import { todayKey, monthKeyOf, monthName, daysInMonth, dayNum, relativeDayLong } from '../lib/dates.js';
import { centsToDisplay, fmtVes, fmtUsd, fmtRate, divRound, fmtCompact, convert } from '../lib/money.js';
import { esc, icon, glyph } from '../ui.js';
import * as R from '../lib/rates.js';
import { BUILD } from '../lib/build.js';

function txRow(tx) {
  const c = cat(tx.categoryId);
  const isIn = tx.kind === 'income';
  return `
    <button class="tx ${tx.hasShot ? 'clip' : ''}" data-act="open-tx" data-id="${esc(tx.id)}">
      <span class="tx-ico" style="background:${c.color}1a;border-color:${c.color}33">${glyph(c.icon)}</span>
      <span class="tx-main">
        <span class="tx-cat">${esc(c.name)}</span>
        <span class="tx-meta">
          ${esc(tx.note || (isIn ? 'Ingreso' : 'Gasto'))}
          ${tx.rateSource === 'manual' ? '· tasa manual' : ''}
        </span>
      </span>
      <span class="tx-amt">
        <span class="a ${isIn ? 'amt-in' : 'amt-out'}">${isIn ? '+' : '−'}${fmtVes(tx.amountVes)}</span>
        <span class="b">${fmtUsd(tx.amountUsd)}</span>
      </span>
    </button>`;
}

export async function render() {
  const today = todayKey(state.settings.tz);
  const month = monthKeyOf(today);
  const start = `${month}-01`;
  const dim = daysInMonth(month);
  const elapsed = dayNum(today);

  // El hero puede mirar gastos o ingresos; el resto de la pantalla lo acompaña.
  const income = state.settings.homeKind === 'income';

  const monthTx = await db.listTx({ start, end: `${month}-${String(dim).padStart(2, '0')}` });
  const kindTx = monthTx.filter((t) => t.kind === (income ? 'income' : 'expense'));
  const todayTx = monthTx.filter((t) => t.day === today && t.kind === (income ? 'income' : 'expense'));

  const totals = sum(monthTx);

  // Saldo acumulado: todo lo que entró menos todo lo que salió, desde el principio.
  const historico = await db.listTx({ start: '2000-01-01', end: today });
  const totalHistorico = sum(historico);
  const saldoVes = totalHistorico.incomeVes - totalHistorico.expenseVes;
  const saldoUsd = totalHistorico.incomeUsd - totalHistorico.expenseUsd;
  const todayTotals = sum(todayTx);

  const mainVes = income ? totals.incomeVes : totals.expenseVes;
  const mainUsd = income ? totals.incomeUsd : totals.expenseUsd;

  // La estadística que acompaña cambia según la vista.
  const crossVes = income ? totals.expenseVes : totals.incomeVes;
  const crossUsd = income ? totals.expenseUsd : totals.incomeUsd;

  const netUsd = totals.incomeUsd - totals.expenseUsd;

  const daysWithData = new Set(monthTx.map((t) => t.day)).size || 1;
  const avgDay = divRound(totals.expenseVes, Math.max(1, daysWithData));
  const incomeCount = monthTx.filter((t) => t.kind === 'income').length;
  const avgIncome = incomeCount ? divRound(totals.incomeVes, incomeCount) : 0;

  const rate = R.state;
  const hasRate = rate.bcv > 0 || rate.binance > 0;
  const preferred = state.settings.rateSource;
  const effRate = R.effectiveRate(rate, preferred);

  // La etiqueta del total en $ no puede decir "Promedio" porque sí: sale de
  // la tasa real que quedó congelada en cada movimiento.
  const imp = impliedRate(monthTx, income ? 'income' : 'expense');
  const convRate = (imp && imp.rate) || effRate || 1;
  const rateNote = !imp
    ? ''
    : imp.exact
      ? `${R.labelFor(imp.source)} ${fmtRate(imp.rate)}`
      : 'tasa mixta';

  const thirdVes = income ? avgIncome : avgDay;
  const thirdUsd = convert(thirdVes, 'VES', 'USD', convRate);

  const pace = divRound(totals.expenseVes, Math.max(1, elapsed));
  const projection = pace * dim;

  const recent = await db.listTx({ start: `${today.slice(0, 8)}01`, end: today });
  const recentSorted = recent
    .filter((t) => t.kind === (income ? 'income' : 'expense'))
    .sort((a, b) => (b.day.localeCompare(a.day)) || (b.ts - a.ts))
    .slice(0, 6);

  const offline = !navigator.onLine;

  return {
    html: `
      <header class="topbar">
        <div>
          <h1>${greeting()}</h1>
          <div class="sub">${esc(relativeDayLong(today, state.settings.tz))}</div>
        </div>
        <div class="top-actions">
          ${offline ? `<span class="offline-pill">${icon('wifi-off')} Offline</span>` : ''}

          <button class="icon-btn" data-act="refresh-rates" aria-label="Actualizar tasa">${icon('refresh')}</button>
          <button class="icon-btn" data-act="go" data-tab="settings" aria-label="Ajustes">${icon('gear')}</button>
        </div>
      </header>

      ${state.update?.hasUpdate ? `
        <button class="card pad" data-act="do-update"
                style="width:100%;text-align:left;display:flex;align-items:center;gap:12px;margin-top:12px">
          <span class="ic" style="color:var(--accent)">${icon('download')}</span>
          <span class="grow">
            <span style="font-size:14px;font-weight:620;display:block">Versión ${esc(state.update.latest)} lista</span>
            <span class="dim" style="font-size:11.5px">Tocá para descargarla e instalar encima</span>
          </span>
          ${icon('chevron', 'chev')}
        </button>` : ''}

      <section class="hero">
        <div class="hero-head">
          <div class="hero-label">${income ? 'Ingreso' : 'Gasto'} de ${esc(monthName(month))}</div>
          <div class="seg accent hero-switch" data-hero-kind role="tablist" aria-label="Qué ver en el resumen">
            <button role="tab" data-val="expense" aria-selected="${!income}">Gastos</button>
            <button role="tab" data-val="income" aria-selected="${income}">Ingresos</button>
          </div>
        </div>
        <div class="hero-amount num">
          <span>${centsToDisplay(mainVes)}</span><span class="cur">Bs</span>
        </div>
        <div class="hero-usd num">≈ ${fmtUsd(mainUsd)}${rateNote ? ` <span class="dim">· ${esc(rateNote)}</span>` : ''}</div>
        <div class="dim" style="font-size:11.5px;text-align:center;margin:10px 0 2px">Saldo acumulado: <b class="num" style="color:var(--text-2)">${fmtCompact(saldoVes, 'VES')}</b> <span style="opacity:.7">${fmtCompact(saldoUsd, 'USD')}</span></div>

        <div class="hero-foot">
          <div class="hero-stat">
            <span>${income ? 'Gastos' : 'Ingresos'}</span>
            <b class="num ${income ? 'amt-out' : 'amt-in'}">${fmtCompact(crossVes, 'VES')}</b>
            <i class="num">${fmtCompact(crossUsd, 'USD')}</i>
          </div>
          <div class="hero-stat">
            <span>Neto</span>
            <b class="num ${totals.netVes >= 0 ? 'amt-in' : 'amt-out'}">${fmtCompact(totals.netVes, 'VES')}</b>
            <i class="num">${fmtCompact(netUsd, 'USD')}</i>
          </div>
          <div class="hero-stat">
            <span>${income ? 'Por ingreso' : 'Día promedio'}</span>
            <b class="num">${fmtCompact(thirdVes, 'VES')}</b>
            <i class="num">${fmtCompact(thirdUsd, 'USD')}</i>
          </div>
        </div>
      </section>

      <div class="rate-card" style="margin-top:12px" data-act="open-rate" role="button" tabindex="0">
        <div class="rate-item">
          <div class="k"><i class="dot ${rate.stale ? 'stale' : 'live'}"></i> BCV</div>
          <div class="v num">${hasRate && rate.bcv ? fmtRate(rate.bcv) : '—'}</div>
        </div>
        <div class="rate-sep"></div>
        <div class="rate-item">
          <div class="k"><i class="dot ${rate.stale ? 'stale' : ''}"></i> Promedio</div>
          <div class="v num">${hasRate && rate.binance ? fmtRate(rate.binance) : '—'}</div>
        </div>
        <div class="rate-sep"></div>
        <div style="text-align:right;flex:none">
          <div class="k dim" style="font-size:10px">${rate.manual ? 'MANUAL' : rate.stale ? 'ÚLTIMA' : 'AHORA'}</div>
          <div class="dim" style="font-size:11px;margin-top:3px;font-weight:600">${esc(R.ageLabel(rate.fetchedAt))}</div>
        </div>
      </div>

      <section class="sec">
        <div class="sec-head">
          <span class="sec-title">Hoy</span>
          ${todayTx.length ? `<span class="dim num" style="font-size:12.5px;font-weight:600">
            ${income
              ? `+${fmtVes(todayTotals.incomeVes)} <span style="opacity:.75">${fmtUsd(todayTotals.incomeUsd)}</span>`
              : `−${fmtVes(todayTotals.expenseVes)} <span style="opacity:.75">${fmtUsd(todayTotals.expenseUsd)}</span>`}
          </span>` : ''}
        </div>
        ${todayTx.length
          ? `<div class="tx-list">${groupByDay(todayTx).map(([day, list]) => list.map(txRow).join('')).join('')}</div>`
          : `<div class="card pad empty" style="padding:26px 20px">
               <div class="empty-ico">${icon('sun', 'ico-lg')}</div>
               <h3>${income ? 'Todavía no registras ingresos hoy' : 'Todavía no registras nada hoy'}</h3>
               <p>${income ? 'Anota lo que entró y lo ves al instante en Bs y en dólares.' : 'Gasta 3 toques y llevas el día al día.'}</p>
               <button class="btn btn-primary btn-sm" style="margin-top:14px" data-act="open-add">Registrar ahora</button>
             </div>`}
      </section>

      ${recentSorted.length > 1 ? `
      <section class="sec">
        <div class="sec-head">
          <span class="sec-title">${income ? 'Últimos ingresos' : 'Últimos movimientos'}</span>
          <button class="link" data-act="go" data-tab="moves">Ver todos ${icon('chevron')}</button>
        </div>
        <div class="tx-list">
          ${recentSorted.map(txRow).join('')}
        </div>
      </section>` : ''}

      ${!income && totals.count > 0 ? `
      <section class="sec">
        <div class="insight">
          <span class="ic">${icon('trend')}</span>
          <p>Al ritmo actual cerrarías ${esc(monthName(month, true))} con <strong>${fmtVes(projection)}</strong>
          (${fmtUsd(Math.round(projection / (effRate || 1)))}). Faltan ${dim - elapsed} días.</p>
        </div>
      </section>` : ''}

      ${BUILD.services ? `<button class="btn btn-block" data-act="go-analytics" style="margin-top:16px">
        ${icon('chart')} Ver el análisis completo
      </button>` : ''}
    `,
    after(root) {
      root.querySelector('[data-act="open-rate"]')?.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); root.querySelector('[data-act="open-rate"]').click(); }
      });

      // Cambiar entre gastos e ingresos en el mismo hero.
      root.querySelectorAll('[data-hero-kind] [data-val]').forEach((btn) => {
        btn.addEventListener('click', () => {
          if (btn.getAttribute('aria-selected') === 'true') return;
          saveSettings({ homeKind: btn.dataset.val });
        });
      });
    }
  };
}

function greeting() {
  const h = Number(new Intl.DateTimeFormat('en-GB', {
    timeZone: state.settings.tz, hour: '2-digit', hour12: false
  }).format(new Date()));
  const name = state.settings.name?.trim();
  if (h < 6) return name ? `Buenas noches, ${name}` : 'Buenas noches';
  if (h < 12) return name ? `Buen día, ${name}` : 'Buen día';
  if (h < 19) return name ? `Buenas tardes, ${name}` : 'Buenas tardes';
  return name ? `Buenas noches, ${name}` : 'Buenas noches';
}
