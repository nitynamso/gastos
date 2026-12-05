/* Análisis: día, mes y año. Dónde se fuga la plata. */

import { state, cat, byCategory, sum, listGoals, goalSavedCents, goalLeftCents, goalProgress } from '../store.js';
import { db } from '../lib/db.js';
import {
  todayKey, addDays, addMonths, eachDay, monthKeyOf, monthName, monthLabelOnly,
  weekdayOf, fmtDayMonth, fmtLong, diffDays
} from '../lib/dates.js';
import { fmtCompact, divRound } from '../lib/money.js';
import { esc, money, icon, glyph } from '../ui.js';
import { barChart, donut, heatmap } from '../charts.js';
import { refresh } from '../router.js';
import { BUILD } from '../lib/build.js';

const ui = { period: 'day', currency: 'VES' };

export function setView(patch) { Object.assign(ui, patch); }

export function reset() { ui.period = 'day'; }

export async function render() {
  const tz = state.settings.tz;
  const today = todayKey(tz);
  const cy = ui.currency;

  const all = (await db.all('tx')).filter((t) => !t.deletedAt);
  const val = (tx) => (cy === 'USD' ? tx.amountUsd : tx.amountVes);

  const period = buildPeriod(ui.period, today, all);
  const { start, end, prevStart, prevEnd } = period;

  const inRange = all.filter((t) => t.day >= start && t.day <= end);
  const inPrev = all.filter((t) => t.day >= prevStart && t.day <= prevEnd);

  const exp = inRange.filter((t) => t.kind === 'expense');
  const inc = inRange.filter((t) => t.kind === 'income');
  const totalExp = exp.reduce((a, t) => a + val(t), 0);
  const totalInc = inc.reduce((a, t) => a + val(t), 0);
  const prevExp = inPrev.filter((t) => t.kind === 'expense').reduce((a, t) => a + val(t), 0);
  const delta = prevExp > 0 ? (totalExp - prevExp) / prevExp : null;

  const nDays = diffDays(end, start) + 1;
  const avg = divRound(totalExp, Math.max(1, nDays));

  // Serie principal
  let series = [];
  let chartTitle = '';
  let chartSub = '';

  if (ui.period === 'day') {
    const keys = eachDay(start, end);
    const map = new Map(keys.map((k) => [k, 0]));
    for (const t of exp) map.set(t.day, (map.get(t.day) || 0) + val(t));
    series = keys.map((k) => ({ label: String(Number(k.slice(8))), value: map.get(k), title: `${fmtDayMonth(k)}: ${money(map.get(k), cy)}` }));
    chartTitle = 'Gasto por día';
    chartSub = `Últimos ${keys.length} días`;
  } else if (ui.period === 'month') {
    const keys = monthKeys(start, end);
    const map = new Map(keys.map((k) => [k, 0]));
    for (const t of exp) { const m = t.day.slice(0, 7); map.set(m, (map.get(m) || 0) + val(t)); }
    series = keys.map((k) => ({ label: monthLabelOnly(k, true), value: map.get(k), title: `${monthName(k)}: ${money(map.get(k), cy)}` }));
    chartTitle = 'Gasto por mes';
    chartSub = `Últimos ${keys.length} meses`;
  } else {
    const keys = yearKeys(start, end);
    const map = new Map(keys.map((k) => [k, 0]));
    for (const t of exp) { const y = t.day.slice(0, 4); map.set(y, (map.get(y) || 0) + val(t)); }
    series = keys.map((k) => ({ label: k, value: map.get(k), title: `${k}: ${money(map.get(k), cy)}` }));
    chartTitle = 'Gasto por año';
    chartSub = keys.length > 1 ? `${keys[0]} – ${keys[keys.length - 1]}` : 'Primer año de datos';
  }

  const maxDay = series.reduce((b, s) => (s.value > b.value ? s : b), { value: 0, label: '—' });
  const { rows: catRows } = byCategory(inRange, 'expense');
  const catRowsCur = catRows.map((r) => ({ ...r, v: cy === 'USD' ? r.usd : r.ves }));
  const totalCur = catRowsCur.reduce((a, r) => a + r.v, 0) || 1;

  // Top días (solo tiene sentido si hay varios días)
  const dayMap = new Map();
  for (const t of exp) if (t.kind === 'expense') dayMap.set(t.day, (dayMap.get(t.day) || 0) + val(t));
  const topDays = [...dayMap.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);

  // Patrón semanal
  const dow = new Array(7).fill(0);
  for (const t of exp) {
    const [y, m, d] = t.day.split('-').map(Number);
    dow[new Date(Date.UTC(y, m - 1, d)).getUTCDay()] += val(t);
  }
  const dowOrder = [1, 2, 3, 4, 5, 6, 0];
  const dowLabels = { 1: 'Lun', 2: 'Mar', 3: 'Mié', 4: 'Jue', 5: 'Vie', 6: 'Sáb', 0: 'Dom' };
  const dowSeries = dowOrder.map((d) => ({ label: dowLabels[d], value: dow[d], title: `${dowLabels[d]}: ${money(dow[d], cy)}` }));
  const dowMax = Math.max(...dow);
  const dowMaxIdx = dow.indexOf(dowMax);
  const dowAvg = dow.reduce((a, b) => a + b, 0) / 7;

  // Mapa de calor de las últimas 26 semanas
  const heatStart = addDays(today, -181);
  const heatDays = eachDay(heatStart, today).map((k) => ({ day: k, value: 0 }));
  const heatIdx = new Map(heatDays.map((h, i) => [h.day, i]));
  for (const t of exp) {
    const i = heatIdx.get(t.day);
    if (i != null) heatDays[i].value += val(t);
  }

  const insights = buildInsights({ inRange, inPrev, val, totalExp, prevExp, catRows: catRowsCur, totalCur, topDays, dow, dowAvg, cy, period: ui.period });

  // Cierre del mes: el mes en curso contra el anterior completo.
  const mesKey = monthKeyOf(today);
  const mesPrevKey = monthKeyOf(addDays(`${mesKey}-01`, -1));
  const txMes = all.filter((t) => t.day >= `${mesKey}-01` && t.day <= today);
  const txPrev = all.filter((t) => t.day >= `${mesPrevKey}-01` && t.day <= `${mesPrevKey}-31`);
  const totMes = sum(txMes);
  const totPrev = sum(txPrev);
  const gastoMes = cy === 'USD' ? totMes.expenseUsd : totMes.expenseVes;
  const gastoPrev = cy === 'USD' ? totPrev.expenseUsd : totPrev.expenseVes;
  const difPct = gastoPrev > 0 ? Math.round(((gastoMes - gastoPrev) / gastoPrev) * 100) : null;
  const metas = await listGoals();

  const prevLabel = ui.period === 'day' ? 'los 30 días previos' : ui.period === 'month' ? 'los 12 meses previos' : 'el periodo previo';

  return {
    html: `
      <header class="topbar">
        <div>
          <h1>Análisis</h1>
          <div class="sub">Dónde se va la plata</div>
        </div>
        <div class="top-actions">
          ${BUILD.services ? `<button class="icon-btn" data-act="go-home" aria-label="Volver">${icon('back')}</button>` : ''}
          <div class="seg" style="width:96px">
            <button data-cur="VES" aria-selected="${cy === 'VES'}">Bs</button>
            <button data-cur="USD" aria-selected="${cy === 'USD'}">$</button>
          </div>
        </div>
      </header>

      <div class="seg" style="margin-top:2px">
        <button data-period="day" aria-selected="${ui.period === 'day'}">Día</button>
        <button data-period="month" aria-selected="${ui.period === 'month'}">Mes</button>
        <button data-period="year" aria-selected="${ui.period === 'year'}">Año</button>
      </div>

      <section class="sec" style="margin-top:14px">
        <div class="kpis">
          <div class="kpi">
            <div class="k">Gastado</div>
            <div class="v num">${money(totalExp, cy)}</div>
            <div class="s">${inRange.filter((t) => t.kind === 'expense').length} registros</div>
          </div>
          <div class="kpi">
            <div class="k">Ingresos</div>
            <div class="v num amt-in">${money(totalInc, cy)}</div>
            <div class="s">neto ${money(totalInc - totalExp, cy)}</div>
          </div>
          <div class="kpi">
            <div class="k">Promedio diario</div>
            <div class="v num">${money(avg, cy)}</div>
            <div class="s">en ${nDays} días</div>
          </div>
          <div class="kpi">
            <div class="k">Vs. periodo previo</div>
            <div class="v num ${delta == null ? '' : delta > 0 ? 'delta-up' : 'delta-down'}">
              ${delta == null ? '—' : `${delta > 0 ? '+' : ''}${(delta * 100).toFixed(0)}%`}
            </div>
            <div class="s">${delta == null ? 'sin datos previos' : prevLabel}</div>
          </div>
        </div>
      </section>

      <section class="sec">
        <div class="chart-card">
          <div class="chart-head">
            <div>
              <div class="chart-title">${esc(chartTitle)}</div>
              <div class="chart-sub">${esc(chartSub)} · promedio ${money(avg, cy)}/día</div>
            </div>
            <div style="text-align:right">
              <div class="num" style="font-size:13px;font-weight:700">${maxDay.value > 0 ? `Máx. ${esc(String(maxDay.label))}` : ''}</div>
              <div class="dim" style="font-size:10.5px">${maxDay.value > 0 ? money(maxDay.value, cy) : ''}</div>
            </div>
          </div>
          ${barChart(series, { currency: cy, height: 132, labelEvery: ui.period === 'day' ? 5 : 1 })}
        </div>
      </section>

      ${ui.period === 'day' ? `
      <section class="sec">
        <div class="sec-head"><span class="sec-title">Mapa de calor · últimas 26 semanas</span></div>
        <div class="card pad" style="padding:14px 12px">
          ${heatmap(heatDays)}
        </div>
      </section>` : ''}

      <section class="sec">
        <div class="sec-head">
          <span class="sec-title">Por categoría</span>
          <span class="dim" style="font-size:11.5px;font-weight:600">${catRowsCur.length} categorías</span>
        </div>
        <div class="card pad" style="padding:16px 14px">
          ${catRowsCur.length ? `
            <div class="row" style="gap:16px;align-items:center">
              ${donut(catRowsCur.slice(0, 6).map((r) => ({
                value: r.v,
                color: cat(r.id).color,
                label: cat(r.id).name
              })), {
                size: 132, thickness: 15,
                centerTop: 'Total',
                centerBottom: fmtCompact(totalCur, cy)
              })}
              <div class="cat-legend">
                ${catRowsCur.slice(0, 5).map((r) => `
                  <div class="cat-legend-row">
                    <i class="cat-legend-dot" style="background:${cat(r.id).color}"></i>
                    <span class="cat-legend-name">${esc(cat(r.id).name)}</span>
                    <span class="cat-legend-val num">${Math.round((r.v / totalCur) * 100)}%</span>
                  </div>`).join('')}
              </div>
            </div>
            <div class="rank" style="margin-top:14px">
              ${catRowsCur.slice(0, 6).map((r, i) => {
                const c = cat(r.id);
                const pct = r.v / totalCur;
                return `<div class="rank-row">
                  <span class="rank-n">${i + 1}</span>
                  <span class="rank-bar">
                    <span class="rank-top">
                      <span>${glyph(c.icon)} ${esc(c.name)}</span>
                      <span class="num">${money(r.v, cy)}</span>
                    </span>
                    <span class="rank-track"><span class="rank-fill" style="width:${(pct * 100).toFixed(1)}%;background:${c.color}"></span></span>
                  </span>
                  <span class="rank-pct" style="width:34px;text-align:right">${Math.round(pct * 100)}%</span>
                </div>`;
              }).join('')}
            </div>
          ` : `<div class="empty" style="padding:18px 0"><div class="empty-ico">${icon('leaf', 'ico-lg')}</div><p>Sin gastos en este periodo.</p></div>`}
        </div>
      </section>

      ${topDays.length > 1 ? `
      <section class="sec">
        <div class="sec-head"><span class="sec-title">Los días más caros</span></div>
        <div class="card pad" style="padding:8px 14px">
          <div class="rank">
            ${topDays.map(([day, v], i) => `
              <div class="rank-row">
                <span class="rank-n" style="${i === 0 ? 'color:var(--expense)' : ''}">${i + 1}</span>
                <span class="rank-bar">
                  <span class="rank-top">
                    <span>${esc(fmtDayMonth(day))} <span class="dim" style="font-weight:600">· ${esc(weekdayOf(day, true))}</span></span>
                    <span class="num">${money(v, cy)}</span>
                  </span>
                  <span class="rank-track"><span class="rank-fill" style="width:${((v / topDays[0][1]) * 100).toFixed(1)}%;background:${i === 0 ? 'var(--expense)' : 'var(--accent)'}"></span></span>
                </span>
              </div>`).join('')}
          </div>
        </div>
      </section>` : ''}

      <section class="sec">
        <div class="sec-head">
          <span class="sec-title">Tu semana</span>
          ${dowMax > 0 ? `<span class="dim" style="font-size:11.5px;font-weight:600">${dowMaxIdx === 0 ? 'domingos' : dowLabels[dowMaxIdx].toLowerCase() + 's'} es tu día fuerte</span>` : ''}
        </div>
        <div class="chart-card">
          ${barChart(dowSeries, { currency: cy, height: 92, showAvg: false, labelEvery: 1 })}
        </div>
      </section>

      ${insights.length ? `
      <section class="sec">
        <div class="sec-head"><span class="sec-title">Lo que dicen tus números</span></div>
        ${insights.map((i) => `<div class="insight"><span class="ic">${icon(i.icon)}</span><p>${i.html}</p></div>`).join('')}
      </section>` : ''}

      <section class="sec">
        <div class="sec-head">
          <span class="sec-title">Cierre de ${esc(monthName(mesKey))}</span>
          <span class="dim" style="font-size:11.5px;font-weight:600">contra ${esc(monthName(mesPrevKey))}</span>
        </div>
        <div class="card pad" style="padding:16px 15px">
          <div class="row" style="align-items:baseline;gap:10px">
            <span class="num" style="font-size:25px;font-weight:720;letter-spacing:-.03em">${esc(money(gastoMes, cy))}</span>
            ${difPct !== null ? `<span class="pill ${difPct > 0 ? 'warn' : 'ok'}" style="margin-left:auto">${difPct > 0 ? '+' : ''}${difPct}%</span>` : ''}
          </div>
          <p class="dim" style="font-size:12px;margin-top:6px;line-height:1.5">
            ${gastoPrev > 0
              ? `El mes pasado gastaste ${esc(money(gastoPrev, cy))}.`
              : 'Es el primer mes con datos, todavía no hay con qué comparar.'}
          </p>
        </div>
      </section>

      <section class="sec">
        <div class="sec-head">
          <span class="sec-title">Metas de ahorro</span>
          <button class="link" data-act="new-goal">${icon('plus')} Nueva</button>
        </div>
        ${metas.length
          ? metas.map((g) => {
              const salvado = goalSavedCents(g);
              const falta = goalLeftCents(g);
              const prog = Math.round(goalProgress(g) * 100);
              const listo = falta === 0;
              return `
                <button class="card pad" data-act="open-goal" data-id="${esc(g.id)}"
                        style="width:100%;text-align:left;display:block;margin-bottom:10px;padding:15px 16px">
                  <div class="row" style="align-items:baseline;gap:8px">
                    <span style="font-size:14.5px;font-weight:650">${esc(g.name)}</span>
                    <span class="num" style="margin-left:auto;font-size:13.5px;font-weight:680;color:${listo ? 'var(--income)' : 'var(--text)'}">${esc(money(salvado, g.currency))}</span>
                  </div>
                  <div class="rank-track" style="margin-top:9px;display:block">
                    <span class="rank-fill" style="display:block;width:${prog}%;background:${listo ? 'var(--income)' : 'var(--accent)'}"></span>
                  </div>
                  <div class="dim" style="font-size:11.5px;margin-top:7px">
                    ${listo ? 'Completa' : `${prog}% · faltan ${esc(money(falta, g.currency))} de ${esc(money(g.targetCents, g.currency))}`}
                  </div>
                </button>`;
            }).join('')
          : `<div class="card pad empty" style="padding:22px 18px">
               <div class="empty-ico">${icon('target', 'ico-lg')}</div>
               <h3>Sin metas todavía</h3>
               <p>Juntá para algo concreto y mirá cómo avanza. Ahorrar no se descuenta de tus gastos.</p>
               <button class="btn btn-primary btn-sm" style="margin-top:14px" data-act="new-goal">Crear una meta</button>
             </div>`}
      </section>
    `,
    after(root) {
      root.querySelectorAll('[data-period]').forEach((b) => b.addEventListener('click', () => {
        ui.period = b.dataset.period;
        refresh();
      }));
      root.querySelectorAll('[data-cur]').forEach((b) => b.addEventListener('click', () => {
        ui.currency = b.dataset.cur;
        refresh();
      }));
    }
  };
}

/* ---------- Periodos ---------- */

function buildPeriod(kind, today, all) {
  if (kind === 'day') {
    const start = addDays(today, -29);
    const end = today;
    return { start, end, prevStart: addDays(start, -30), prevEnd: addDays(start, -1) };
  }
  if (kind === 'month') {
    const endMonth = monthKeyOf(today);
    const startMonth = monthKeyOf(addMonths(`${endMonth}-01`, -11));
    const end = today;
    const start = `${startMonth}-01`;
    const prevEnd = addDays(start, -1);
    const prevStart = `${monthKeyOf(addMonths(`${startMonth}-01`, -12))}-01`;
    return { start, end, prevStart, prevEnd };
  }
  // año
  const years = all.length ? all.map((t) => Number(t.day.slice(0, 4))) : [Number(today.slice(0, 4))];
  const minY = Math.min(...years, Number(today.slice(0, 4)));
  const start = `${minY}-01-01`;
  const end = today;
  return { start, end, prevStart: `${minY - 1}-01-01`, prevEnd: `${minY - 1}-12-31` };
}

function monthKeys(start, end) {
  const out = [];
  let m = start.slice(0, 7);
  const last = end.slice(0, 7);
  let guard = 0;
  while (m <= last && guard++ < 240) {
    out.push(m);
    m = monthKeyOf(addMonths(`${m}-01`, 1));
  }
  return out;
}

function yearKeys(start, end) {
  const a = Number(start.slice(0, 4));
  const b = Number(end.slice(0, 4));
  const out = [];
  for (let y = a; y <= b; y++) out.push(String(y));
  return out;
}

/* ---------- Insights ---------- */

function buildInsights({ inRange, inPrev, val, totalExp, prevExp, catRows, totalCur, topDays, dow, dowAvg, cy, period }) {
  const out = [];
  if (!inRange.length) return out;

  const expNow = inRange.filter((t) => t.kind === 'expense');
  const expPrev = inPrev.filter((t) => t.kind === 'expense');
  const usdNow = expNow.reduce((a, t) => a + t.amountUsd, 0);
  const usdPrev = expPrev.reduce((a, t) => a + t.amountUsd, 0);
  const vesNow = expNow.reduce((a, t) => a + t.amountVes, 0);
  const vesPrev = expPrev.reduce((a, t) => a + t.amountVes, 0);

  // Divergencia Bs vs USD: el insight que importa en Venezuela.
  if (vesPrev > 0 && usdPrev > 0 && prevExp > 0) {
    const dVes = (vesNow - vesPrev) / vesPrev;
    const dUsd = (usdNow - usdPrev) / usdPrev;
    if (dVes > 0.08 && dUsd < 0.02 && Math.abs(dVes - dUsd) > 0.1) {
      out.push({
        icon: 'spark',
        html: `En bolívares gastaste <strong>${(dVes * 100).toFixed(0)}% más</strong>, pero en dólares <strong>${(dUsd * 100).toFixed(0)}%</strong>. Ese aumento es inflación, no un cambio en tu estilo de vida.`
      });
    } else if (dUsd > 0.15) {
      out.push({
        icon: 'alert',
        html: `Tu gasto real subió <strong>${(dUsd * 100).toFixed(0)}%</strong> en dólares. Esto sí es consumo nuevo, no inflación.`
      });
    }
  }

  if (catRows.length) {
    const top3 = catRows.slice(0, 3);
    const share = top3.reduce((a, r) => a + r.v, 0) / (totalCur || 1);
    if (share > 0.55) {
      out.push({
        icon: 'target',
        html: `Tus 3 categorías top (<strong>${top3.map((r) => esc(cat(r.id).name)).join(', ')}</strong>) se llevan el <strong>${Math.round(share * 100)}%</strong> del gasto. Ahí está la fuga.`
      });
    }
  }

  if (topDays.length) {
    const [day, v] = topDays[0];
    out.push({
      icon: 'calendar',
      html: `Tu día más caro fue el <strong>${esc(weekdayOf(day))} ${esc(fmtLong(day))}</strong> con <strong>${money(v, cy)}</strong>.`
    });
  }

  if (dowAvg > 0) {
    const max = Math.max(...dow);
    const idx = dow.indexOf(max);
    if (max > dowAvg * 1.3) {
      const names = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
      out.push({
        icon: 'chart',
        html: `Los <strong>${names[idx]}s</strong> gastas ${Math.round((max / dowAvg - 1) * 100)}% más que un día promedio. Ojo con los planes de fin de semana.`
      });
    }
  }

  // Racha sin registrar
  if (period === 'day') {
    const days = new Set(inRange.map((t) => t.day));
    let streak = 0;
    let d = todayKey(state.settings.tz);
    while (!days.has(d) && streak < 30) { streak++; d = addDays(d, -1); }
    if (streak >= 3) {
      out.push({
        icon: 'clock',
        html: `Llevas <strong>${streak} días</strong> sin registrar nada. Los olvidos son la fuga invisible.`
      });
    }
  }

  return out.slice(0, 4);
}
