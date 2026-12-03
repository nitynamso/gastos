/* Gráficas en SVG puro. Sin librerías: se ven nítidas, pesan nada y
   responden al tema. Las etiquetas van en HTML (no en SVG) para que el
   texto nunca se deforme al escalar. */

import { esc, money } from './ui.js';
import { fmtCompact } from './lib/money.js';

let gid = 0;

/**
 * Barras verticales.
 * @param {Array<{label:string, value:number, tone?:string, title?:string}>} series
 * @param {{height?:number, currency?:string, highlightMax?:boolean,
 *          color?:string, showAvg?:boolean, labelEvery?:number, onTap?:boolean}} opts
 */
export function barChart(series, opts = {}) {
  const {
    height = 118,
    currency = 'VES',
    highlightMax = true,
    color = 'expense',
    showAvg = true,
    labelEvery = 0
  } = opts;

  const n = series.length || 1;
  const W = Math.max(240, n * 12);
  const H = height;
  const padBottom = showAvg ? 8 : 0;
  const usable = H - padBottom - 6;

  const max = Math.max(1, ...series.map((s) => s.value || 0));
  const avg = series.length ? series.reduce((a, s) => a + (s.value || 0), 0) / series.length : 0;
  const maxIdx = series.reduce((best, s, i) => (s.value > (series[best]?.value ?? -1) ? i : best), 0);

  const gap = n > 26 ? 1.1 : n > 14 ? 1.8 : 3;
  const bw = Math.max(1, (W - gap * (n - 1)) / n);
  const id = `bg${++gid}`;
  const tone = color === 'income' ? 'var(--income)' : color === 'accent' ? 'var(--accent)' : 'var(--expense)';

  const bars = series.map((s, i) => {
    const v = s.value || 0;
    const h = v > 0 ? Math.max(2, (v / max) * usable) : 0;
    const x = i * (bw + gap);
    const y = H - padBottom - h;
    const isMax = highlightMax && i === maxIdx && v > 0;
    const fill = isMax ? `url(#${id})` : v > 0 ? `color-mix(in srgb, ${tone} 42%, var(--surface-3))` : 'transparent';
    const title = s.title || `${s.label}: ${money(v, currency)}`;
    return `<rect class="bar-hit" x="${x.toFixed(2)}" y="${y.toFixed(2)}" width="${bw.toFixed(2)}" height="${Math.max(h, v > 0 ? 2 : 1).toFixed(2)}" rx="${Math.min(3, bw / 2.2).toFixed(2)}" fill="${fill}"><title>${esc(title)}</title></rect>`;
  }).join('');

  const avgY = H - padBottom - (avg / max) * usable;
  const avgLine = showAvg && avg > 0
    ? `<line x1="0" x2="${W}" y1="${avgY.toFixed(2)}" y2="${avgY.toFixed(2)}" stroke="var(--text-3)" stroke-width="1" stroke-dasharray="3 4" opacity=".55" vector-effect="non-scaling-stroke"/>`
    : '';

  const every = labelEvery || (n > 24 ? 5 : n > 14 ? 3 : n > 8 ? 2 : 1);
  const labels = series.map((s, i) => {
    const show = i % every === 0 || i === n - 1;
    return `<span class="chart-x-cell">${show ? esc(s.label) : ''}</span>`;
  }).join('');

  return `
    <div class="chart-wrap">
      <svg class="chart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" height="${H}" role="img">
        <defs>
          <linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="${tone}" stop-opacity="1"/>
            <stop offset="100%" stop-color="${tone}" stop-opacity=".55"/>
          </linearGradient>
        </defs>
        ${avgLine}
        ${bars}
      </svg>
      <div class="chart-x">${labels}</div>
    </div>`;
}

/** Donut de categorías. */
export function donut(slices, { size = 148, thickness = 16, centerTop = '', centerBottom = '' } = {}) {
  const total = slices.reduce((a, s) => a + s.value, 0) || 1;
  const r = (size - thickness) / 2;
  const c = size / 2;
  const circ = 2 * Math.PI * r;
  let offset = 0;

  const rings = slices.map((s) => {
    const frac = s.value / total;
    const len = Math.max(frac * circ - 1.5, 0.6);
    const seg = `<circle cx="${c}" cy="${c}" r="${r}" fill="none" stroke="${s.color}" stroke-width="${thickness}"
      stroke-dasharray="${len.toFixed(2)} ${(circ - len).toFixed(2)}"
      stroke-dashoffset="${(-offset).toFixed(2)}" stroke-linecap="round"
      transform="rotate(-90 ${c} ${c})"><title>${esc(s.label)}</title></circle>`;
    offset += frac * circ;
    return seg;
  }).join('');

  return `
    <div class="donut-wrap" style="width:${size}px;height:${size}px">
      <svg viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" aria-hidden="true">
        <circle cx="${c}" cy="${c}" r="${r}" fill="none" stroke="var(--surface-3)" stroke-width="${thickness}" opacity=".45"/>
        ${rings}
      </svg>
      <div class="donut-center">
        <span class="donut-top">${esc(centerTop)}</span>
        <span class="donut-bottom num">${esc(centerBottom)}</span>
      </div>
    </div>`;
}

/** Mapa de calor tipo calendario, semanas en columnas. */
export function heatmap(days, { weeks = 0, tz = 'America/Caracas' } = {}) {
  // days: [{day, value}] ordenados.
  if (!days.length) return '';
  const first = days[0].day;
  const [y, m, d] = first.split('-').map(Number);
  const firstDow = (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7; // lunes = 0
  const values = days.map((x) => x.value);
  const max = Math.max(1, ...values);
  const avg = values.reduce((a, b) => a + b, 0) / (values.length || 1);

  const flat = [];
  for (let i = 0; i < firstDow; i++) flat.push(null);
  for (const x of days) flat.push(x);

  const nWeeks = weeks || Math.ceil(flat.length / 7);
  const cells = [];
  for (let w = 0; w < nWeeks; w++) {
    for (let dow = 0; dow < 7; dow++) {
      const item = flat[w * 7 + dow];
      if (!item) { cells.push('<div class="heat-cell" style="background:transparent"></div>'); continue; }
      const v = item.value;
      let alpha = 0;
      if (v > 0) {
        const ratio = v / max;
        alpha = 0.16 + ratio * 0.84;
      }
      const strong = v > 0 && v >= avg * 1.6;
      const bg = v === 0
        ? 'var(--surface-2)'
        : `color-mix(in srgb, ${strong ? 'var(--expense)' : 'var(--accent)'} ${Math.round(alpha * 100)}%, var(--surface-2))`;
      cells.push(`<div class="heat-cell" style="background:${bg}" title="${esc(item.day)} · ${esc(money(v, 'VES'))}"></div>`);
    }
  }

  return `
    <div class="heat" style="grid-template-columns:repeat(${nWeeks},1fr);display:grid;grid-auto-flow:column;grid-template-rows:repeat(7,1fr);gap:3px">
      ${cells.join('')}
    </div>
    <div class="heat-legend">
      <span>menos</span>
      <i class="heat-swatch" style="background:var(--surface-2)"></i>
      <i class="heat-swatch" style="background:color-mix(in srgb, var(--accent) 35%, var(--surface-2))"></i>
      <i class="heat-swatch" style="background:color-mix(in srgb, var(--accent) 70%, var(--surface-2))"></i>
      <i class="heat-swatch" style="background:var(--expense)"></i>
      <span>más</span>
    </div>`;
}

/** Barra de progreso simple. */
export function meter(pct, color = 'var(--accent)') {
  const p = Math.max(0, Math.min(1, pct));
  return `<div class="rank-track" style="margin-top:0"><div class="rank-fill" style="width:${(p * 100).toFixed(1)}%;background:${color}"></div></div>`;
}

export { fmtCompact };
