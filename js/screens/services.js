/* Servicios: las pantallas que vendo.
 *
 * Tres niveles: servicio → cuenta real (correo) → puesto (perfil o miembro
 * extra). El puesto se alquila por meses; acá se ve quién está en cada uno,
 * hasta cuándo, y si ya pagó. */

import { state, listServices, listSubs, listSlots, listSales, activeSaleOf, saleStatus, daysToDue, slotName } from '../store.js';
import { todayKey, fmtLong } from '../lib/dates.js';
import { fmtMoney, fmtUsd, convert, centsToDisplay } from '../lib/money.js';
import { esc, icon } from '../ui.js';
import * as R from '../lib/rates.js';

/** Color + inicial del servicio, para no depender de íconos nuevos. */
function serviceBadge(service, size = '') {
  return `<span class="tx-ico ${size}" style="background:${service.color}22;border-color:${service.color}44;color:${service.color};font-weight:800">
    ${esc((service.name || '?').slice(0, 1).toUpperCase())}
  </span>`;
}

function slotRow(slot, sale, service, today, rate) {
  const status = saleStatus(sale, today);
  const due = sale?.dueDate ? daysToDue(sale, today) : null;

  let meta = 'Libre';
  let amount = '';
  let tone = '';

  if (sale) {
    const cuando = due === 0 ? 'vence hoy'
      : due === 1 ? 'vence mañana'
        : due > 1 ? `vence en ${due} días`
          : `venció hace ${Math.abs(due)} día${Math.abs(due) === 1 ? '' : 's'}`;

    const pago = sale.paidAt ? 'pagado' : 'SIN PAGAR';
    meta = `${sale.client} · ${cuando} · ${pago}`;
    amount = fmtMoney(sale.priceCents, sale.currency);
    tone = status === 'overdue' || !sale.paidAt ? 'amt-out' : '';
  } else if (status === 'released') {
    meta = 'Libre';
  }

  return `
    <button class="tx" data-act="open-slot" data-id="${esc(slot.id)}">
      <span class="tx-ico" style="background:var(--surface-3);border-color:var(--line)">
        ${slot.type === 'extra' ? icon('spark') : icon('tv')}
      </span>
      <span class="tx-main">
        <span class="tx-cat">${esc(slotName(slot))}${sale ? ` · ${esc(sale.client)}` : ''}</span>
        <span class="tx-meta">${esc(meta)}</span>
      </span>
      <span class="tx-amt">
        <span class="a ${tone}">${esc(amount)}</span>
        <span class="b">${!sale && slot.type === 'extra' ? esc(fmtMoney(service.extraPrice, service.currency)) : ''}</span>
      </span>
    </button>`;
}

export async function render() {
  const today = todayKey(state.settings.tz);
  const [services, subs, slots, sales] = await Promise.all([
    listServices(), listSubs(), listSlots(), listSales()
  ]);

  const rate = R.effectiveRate(R.state, state.settings.rateSource) || 0;
  const activas = sales.filter((s) => s.status === 'active');

  const ocupados = activas.length;
  const totalPuestos = slots.length;
  const sinPagar = activas.filter((s) => !s.paidAt);
  const porVencer = activas.filter((s) => {
    const d = daysToDue(s, today);
    return d !== null && d >= 0 && d <= 2;
  });
  const atrasadas = activas.filter((s) => {
    const d = daysToDue(s, today);
    return d !== null && d < 0;
  });

  // Cuánto entra al mes si todo se cobra (en dólares, que es como se cobra).
  const mensual = activas.reduce((a, s) => a + convert(s.priceCents / Math.max(1, s.months), s.currency, 'USD', rate), 0);

  const blocks = services.map((service) => {
    const misSubs = subs.filter((s) => s.serviceId === service.id);
    if (!misSubs.length) {
      return `
        <section class="sec">
          <div class="sec-head">
            <span class="sec-title">${esc(service.name)}</span>
            <button class="link" data-act="new-sub" data-service="${esc(service.id)}">${icon('plus')} Cuenta</button>
          </div>
          <button class="card pad" data-act="new-sub" data-service="${esc(service.id)}"
                  style="width:100%;text-align:left;display:block">
            <div class="dim" style="font-size:12.5px;line-height:1.5">
              Todavía no cargaste ninguna cuenta de ${esc(service.name)}.
              Agregá el correo y cuántos perfiles permite.
            </div>
          </button>
        </section>`;
    }

    return `
      <section class="sec">
        <div class="sec-head">
          <span class="sec-title">${esc(service.name)}</span>
          <button class="link" data-act="new-sub" data-service="${esc(service.id)}">${icon('plus')} Cuenta</button>
        </div>
        ${misSubs.map((sub) => {
          const suyos = slots.filter((x) => x.subId === sub.id);
          const libres = suyos.filter((x) => !activeSaleOf(activas, x.id)).length;
          const vencidas = suyos.filter((x) => {
            const s = activeSaleOf(activas, x.id);
            return s && daysToDue(s, today) < 0;
          }).length;

          return `
            <div class="card acct">
              <button class="acct-head" data-act="toggle-sub" aria-expanded="false"
                      style="display:flex;align-items:center;gap:10px;padding:14px 14px;width:100%;text-align:left">
                ${serviceBadge(service)}
                <div class="grow" style="min-width:0">
                  <div style="font-size:14px;font-weight:620;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">
                    ${esc(sub.email || 'Sin correo')}
                  </div>
                  <div class="dim" style="font-size:11.5px">
                    ${suyos.length} puesto${suyos.length === 1 ? '' : 's'} · ${libres} libre${libres === 1 ? '' : 's'}${vencidas ? ` · <span style="color:var(--expense);font-weight:650">${vencidas} vencida${vencidas === 1 ? '' : 's'}</span>` : ''}
                  </div>
                </div>
                ${icon('chevron', 'chev acct-chev')}
              </button>
              <div class="acct-body" data-body hidden>
                <div class="tx-list" style="margin:0 -14px">
                  ${suyos.map((slot) => slotRow(slot, activeSaleOf(activas, slot.id), service, today, rate)).join('')}
                </div>
                <button class="link" data-act="open-sub" data-id="${esc(sub.id)}"
                        style="margin:6px auto 14px;display:flex;justify-content:center">
                  Editar esta cuenta
                </button>
              </div>
            </div>`;
        }).join('')}
      </section>`;
  }).join('');

  return {
    html: `
      <header class="topbar">
        <div>
          <h1>Servicios</h1>
          <div class="sub">
            ${ocupados} de ${totalPuestos} puestos ocupados${sinPagar.length ? ` · ${sinPagar.length} sin pagar` : ''}
          </div>
        </div>
        <div class="top-actions">
          <button class="icon-btn" data-act="new-service" aria-label="Nuevo servicio">${icon('plus')}</button>
          <button class="icon-btn" data-act="go-home" aria-label="Volver">${icon('back')}</button>
        </div>
      </header>

      <section class="hero">
        <div class="hero-label">Puestos activos</div>
        <div class="hero-amount num"><span>${ocupados}</span><span class="cur">de ${totalPuestos}</span></div>
        <div class="hero-usd num">≈ ${fmtUsd(mensual)} al mes si se cobra todo</div>
        <div class="hero-foot">
          <div class="hero-stat">
            <span>Por vencer</span>
            <b class="num ${porVencer.length ? 'amt-out' : ''}">${porVencer.length}</b>
          </div>
          <div class="hero-stat">
            <span>Vencidas</span>
            <b class="num ${atrasadas.length ? 'amt-out' : ''}">${atrasadas.length}</b>
          </div>
          <div class="hero-stat">
            <span>Sin pagar</span>
            <b class="num ${sinPagar.length ? 'amt-out' : ''}">${sinPagar.length}</b>
          </div>
        </div>
      </section>

      ${sinPagar.length ? `
        <div class="insight" style="margin-top:12px">
          <span class="ic" style="color:var(--warn)">${icon('alert')}</span>
          <p>Tenés <strong>${sinPagar.length}</strong> puesto${sinPagar.length === 1 ? '' : 's'} sin cobrar.
          Tocá el puesto para cobrarlo o suspenderlo.</p>
        </div>` : ''}

      ${blocks || `<div class="card pad empty" style="padding:26px 20px">
          <div class="empty-ico">${icon('tv', 'ico-lg')}</div>
          <h3>Sin servicios</h3>
          <p>Agregá Netflix, Disney+ o el que vendas para empezar a controlar las fechas.</p>
        </div>`}

      <div style="height:12px"></div>
    `
  };
}
