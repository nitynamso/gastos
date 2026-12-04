/* Pantalla Deudas, en dos sentidos:
     'owe'  → lo que YO debo (no es gasto hasta pagarla)
     'owed' → lo que ME deben (no es ingreso hasta cobrarla)
   Nada de aquí entra en los totales hasta que se marca. */

import { state, saveSettings, debtTotals, cat, normalizeDebt, debtPaidCents, debtRemainingCents } from '../store.js';
import { db } from '../lib/db.js';
import { todayKey, fmtLong, dueLabel } from '../lib/dates.js';
import { fmtVes, fmtUsd, fmtMoney, centsToDisplay, convert } from '../lib/money.js';
import { esc, icon, glyph } from '../ui.js';
import * as R from '../lib/rates.js';

/** "Vence en 3 días" / "Venció hace 2 días". */
const dueText = (debt, today) => (debt.dueDate ? dueLabel(debt.dueDate, state.settings.tz) : 'Sin fecha');

/** Cómo se dice cada cosa según el lado. */
const WORDS = {
  owe: {
    title: 'Deudas',
    hero: 'Debes · todavía no es un gasto',
    pending: 'Por pagar',
    settled: 'Pagadas',
    settledHint: 'estas ya cuentan como gasto',
    overdue: 'Vencidas',
    settledStat: 'Ya pagadas',
    emptyTitle: 'No tienes deudas anotadas',
    emptyText: 'Anota lo que debes y no se te suma a los gastos hasta que lo pagues.',
    emptyBtn: 'Anotar una deuda',
    insight: 'Estas deudas <strong>no</strong> están en tus gastos. Podés abonar por partes: cada abono registra su gasto con la tasa de ese día y el resto sigue pendiente.',
    newLabel: 'Anotar deuda'
  },
  owed: {
    title: 'Me deben',
    hero: 'Te deben · todavía no es un ingreso',
    pending: 'Por cobrar',
    settled: 'Cobradas',
    settledHint: 'estas ya cuentan como ingreso',
    overdue: 'Atrasadas',
    settledStat: 'Ya cobradas',
    emptyTitle: 'Nadie te debe nada anotado',
    emptyText: 'Anota lo que te deben y no se te suma a los ingresos hasta que lo cobres.',
    emptyBtn: 'Anotar quién me debe',
    insight: 'Esta plata <strong>no</strong> está en tus ingresos todavía. Podés cobrar por partes: cada cobro registra su ingreso con la tasa de ese día y el resto sigue pendiente.',
    newLabel: 'Anotar quién me debe'
  }
};

function debtRow(raw, today, rate, view) {
  const debt = normalizeDebt(raw);
  const c = cat(debt.categoryId);
  const saldo = debtRemainingCents(debt);
  const abonado = debtPaidCents(debt);
  const settled = saldo === 0 && abonado > 0;
  const late = !settled && debt.dueDate && debt.dueDate < today;

  // Lo que importa es el saldo: si ya abonaste parte, se muestra lo que falta.
  const shown = settled ? debt.amountCents : saldo;

  const other = debt.currency === 'USD'
    ? fmtVes(convert(shown, 'USD', 'VES', rate))
    : fmtUsd(convert(shown, 'VES', 'USD', rate));

  const meta = settled
    ? `${view === 'owed' ? 'Cobrada' : 'Pagada'} · ${fmtLong(debt.paidDay || today)}`
    : abonado > 0
      ? `Abonado ${fmtMoney(abonado, debt.currency)} · ${dueText(debt, today)}`
      : dueText(debt, today);

  return `
    <button class="tx ${settled ? 'is-paid' : ''}" data-act="open-debt" data-id="${esc(debt.id)}">
      <span class="tx-ico" style="background:${c.color}1a;border-color:${c.color}33">${glyph(c.icon)}</span>
      <span class="tx-main">
        <span class="tx-cat">${esc(debt.what)}</span>
        <span class="tx-meta">${esc(meta)}</span>
      </span>
      <span class="tx-amt">
        <span class="a ${late ? 'amt-out' : ''}">${esc(fmtMoney(shown, debt.currency))}</span>
        <span class="b">${rate > 0 ? `≈ ${esc(other)}` : ''}</span>
      </span>
    </button>`;
}

export async function render() {
  const today = todayKey(state.settings.tz);
  const view = state.settings.debtsView === 'owed' ? 'owed' : 'owe';
  const w = WORDS[view];

  const all = (await db.listDebts())
    .map(normalizeDebt)
    .filter((d) => d.dir === view);

  const rate = R.effectiveRate(R.state, state.settings.rateSource) || 0;
  const t = debtTotals(all, rate);

  const pending = all
    .filter((d) => debtRemainingCents(d) > 0)
    .sort((a, b) => {
      if (a.dueDate && b.dueDate) return a.dueDate.localeCompare(b.dueDate);
      if (a.dueDate) return -1;
      if (b.dueDate) return 1;
      return b.createdAt - a.createdAt;
    });

  const paid = all
    .filter((d) => debtRemainingCents(d) === 0 && debtPaidCents(d) > 0)
    .sort((a, b) => (b.paidAt || 0) - (a.paidAt || 0))
    .slice(0, 12);

  return {
    html: `
      <header class="topbar">
        <div>
          <h1>${w.title}</h1>
          <div class="sub">
            ${t.pending === 0
              ? 'Nada pendiente'
              : `${t.pending} ${view === 'owed' ? 'sin cobrar' : 'sin pagar'}${t.overdue ? ` · ${t.overdue} ${view === 'owed' ? 'atrasada' : 'vencida'}${t.overdue === 1 ? '' : 's'}` : ''}${t.partial ? ` · ${t.partial} con abono${t.partial === 1 ? '' : 's'}` : ''}`}
          </div>
        </div>
        <div class="top-actions">
          <button class="icon-btn" data-act="new-debt" aria-label="${w.newLabel}">${icon('plus')}</button>
        </div>
      </header>

      <div class="seg" role="tablist" aria-label="¿Debo o me deben?" style="margin-bottom:14px">
        <button role="tab" data-act="set-debts-view" data-val="owe" aria-selected="${view === 'owe'}">Debo</button>
        <button role="tab" data-act="set-debts-view" data-val="owed" aria-selected="${view === 'owed'}">Me deben</button>
      </div>

      <section class="hero">
        <div class="hero-label">${w.hero}</div>
        <div class="hero-amount num">
          <span>${centsToDisplay(t.ves)}</span><span class="cur">Bs</span>
        </div>
        <div class="hero-usd num">
          ≈ ${fmtUsd(t.usd)}${t.hasUsd && rate > 0 ? ' <span class="dim">· a la tasa de hoy</span>' : ''}
        </div>
        <div class="hero-foot">
          <div class="hero-stat">
            <span>Pendientes</span>
            <b class="num">${t.pending}</b>
          </div>
          <div class="hero-stat">
            <span>${w.overdue}</span>
            <b class="num ${t.overdue ? 'amt-out' : ''}">${t.overdue}</b>
          </div>
          <div class="hero-stat">
            <span>${w.settledStat}</span>
            <b class="num">${t.paid}</b>
          </div>
        </div>
      </section>

      ${t.pending > 0 ? `
        <div class="insight" style="margin-top:12px">
          <span class="ic">${icon('clock')}</span>
          <p>${w.insight}</p>
        </div>` : ''}

      <section class="sec">
        <div class="sec-head">
          <span class="sec-title">${w.pending}</span>
          ${pending.length ? `<button class="link" data-act="new-debt">${icon('plus')} Anotar</button>` : ''}
        </div>
        ${pending.length
          ? `<div class="tx-list">${pending.map((d) => debtRow(d, today, rate, view)).join('')}</div>`
          : `<div class="card pad empty" style="padding:26px 20px">
               <div class="empty-ico">${icon('debt', 'ico-lg')}</div>
               <h3>${w.emptyTitle}</h3>
               <p>${w.emptyText}</p>
               <button class="btn btn-primary btn-sm" style="margin-top:14px" data-act="new-debt">${w.emptyBtn}</button>
             </div>`}
      </section>

      ${paid.length ? `
        <section class="sec">
          <div class="sec-head">
            <span class="sec-title">${w.settled}</span>
            <span class="dim" style="font-size:11.5px">${w.settledHint}</span>
          </div>
          <div class="tx-list">${paid.map((d) => debtRow(d, today, rate, view)).join('')}</div>
        </section>` : ''}
    `
  };
}

/** El switch de arriba: cambia de lado y se acuerda. */
export function setView(view) {
  return saveSettings({ debtsView: view === 'owed' ? 'owed' : 'owe' });
}
