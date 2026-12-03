/* Hojas (bottom sheets) de la app: registro rápido, tasa y detalle. */

import { state, cat, catsOf, addTx, updateTx, account, saveSettings, rateForEdit } from './store.js';
import { db } from './lib/db.js';
import { todayKey, addDays, relativeDay, fmtLong } from './lib/dates.js';
import { fmtUsd, fmtVes, fmtRate, fmtRateInput, convert } from './lib/money.js';
import { appendKey, formatRaw, rawToCents, centsToRaw } from './lib/input.js';
import { esc, icon, glyph, openSheet, toast, haptic, confirmSheet, money } from './ui.js';
import * as R from './lib/rates.js';

/* ---------- Imagen: compresión en cliente ---------- */

async function compressImage(file, { max = 1600, quality = 0.78 } = {}) {
  let source;
  try {
    source = await createImageBitmap(file);
  } catch {
    source = await new Promise((res, rej) => {
      const img = new Image();
      img.onload = () => res(img);
      img.onerror = rej;
      img.src = URL.createObjectURL(file);
    });
  }
  const w0 = source.width || source.naturalWidth;
  const h0 = source.height || source.naturalHeight;
  const scale = Math.min(1, max / Math.max(w0, h0));
  const w = Math.max(1, Math.round(w0 * scale));
  const h = Math.max(1, Math.round(h0 * scale));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(source, 0, 0, w, h);

  const blob = await new Promise((res) => canvas.toBlob(res, 'image/webp', quality));
  return blob || file;
}

/* ---------- Captura: cámara nativa o input del navegador ---------- */

/** data:image/jpeg;base64,... -> Blob */
function dataUrlToBlob(dataUrl) {
  const [head, b64] = String(dataUrl).split(',');
  const mime = (head.match(/data:([^;]+)/) || [])[1] || 'image/jpeg';
  if (!head.includes('base64')) {
    const bin = decodeURIComponent(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type: mime });
  }
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

/**
 * Pide una foto. En Cordova usa el plugin de cámara (más fiable que
 * <input capture> dentro del WebView); si no existe, cae al input.
 * Devuelve el Blob o null si el usuario canceló (y null además si delega en
 * el input, que resolverá por su propio evento `change`).
 */
export async function takePhoto(fileInput) {
  const cam = globalThis.Camera || globalThis.navigator?.camera;

  if (cam && typeof cam.getPicture === 'function') {
    const DT = cam.DestinationType || {};
    const ST = cam.PictureSourceType || {};
    try {
      const dataUrl = await new Promise((resolve, reject) => {
        cam.getPicture(resolve, reject, {
          quality: 70,
          destinationType: DT.DATA_URL ?? 0,
          sourceType: ST.CAMERA ?? 1,
          mediaType: cam.MediaType?.PICTURE ?? 0,
          correctOrientation: true,
          targetWidth: 1600,
          targetHeight: 1600,
          saveToPhotoAlbum: false
        });
      });
      return dataUrlToBlob(dataUrl);
    } catch (err) {
      const msg = String(err?.message || err);
      // Cancelar o negar permiso no debe romper el formulario.
      if (/cancel/i.test(msg)) return null;
      console.warn('[camera] falló el plugin, usando el input', msg);
    }
  }

  fileInput?.click();
  return null;
}

/* ---------- Tasa vigente para el formulario ---------- */

async function resolveRate(day, source) {
  if (day === todayKey() && (R.state.bcv || R.state.binance)) {
    return { rate: R.effectiveRate(R.state, source), row: R.state };
  }
  const row = await R.rateFor(day);
  return { rate: R.effectiveRate(row, source), row };
}

/* ---------- Formulario de transacción ---------- */

export async function openTxSheet({ tx = null, kind = 'expense' } = {}) {
  const editing = !!tx;
  const tz = state.settings.tz;

  const draft = {
    kind: tx?.kind || kind,
    raw: tx ? centsToRaw(tx.amountOriginal) : '',
    currency: tx?.currencyOriginal || state.settings.defaultCurrency || 'VES',
    categoryId: tx?.categoryId || null,
    accountId: tx?.accountId || state.settings.lastAccountId || 'a-cash',
    day: tx?.day || todayKey(tz),
    note: tx?.note || '',
    rateSource: tx?.rateSource || state.settings.rateSource || 'binance',
    rateTouched: false,
    shot: null,
    removeShot: false
  };
  if (!draft.categoryId) {
    const list = catsOf(draft.kind);
    const last = list.find((c) => c.id === state.settings.lastCategoryId);
    draft.categoryId = (last || list[0])?.id;
  }

  let rateInfo = await resolveRate(draft.day, draft.rateSource);
  let previewUrl = null;
  let unsubscribeRates = null;

  const body = `
    <div class="kind-toggle" role="tablist" aria-label="Tipo de movimiento" style="margin-bottom:4px">
      <button role="tab" data-kind="expense" aria-selected="${draft.kind === 'expense'}">Gasto</button>
      <button role="tab" data-kind="income" aria-selected="${draft.kind === 'income'}">Ingreso</button>
    </div>

    <div class="amount-display">
      <div class="amount-line">
        <span class="num amount-val is-zero" data-amount>0</span>
        <button class="amount-cur num" data-cur aria-label="Cambiar moneda">${draft.currency === 'USD' ? '$' : 'Bs'}</button>
      </div>
      <div class="amount-conv" data-conv></div>
    </div>

    <div class="field" style="margin-top:6px;margin-bottom:2px">
      <div class="chips" data-chips></div>
    </div>

    <div class="keypad" role="group" aria-label="Teclado numérico">
      ${['1','2','3','4','5','6','7','8','9'].map((d) => `<button class="key" data-key="${d}">${d}</button>`).join('')}
      <button class="key" data-key="," aria-label="Coma decimal">,</button>
      <button class="key" data-key="0">0</button>
      <button class="key aux" data-key="back" aria-label="Borrar (mantén para limpiar)">${icon('back')}</button>
    </div>

    <div class="chips" style="margin-top:10px">
      <button class="chip" data-day="${todayKey(tz)}" aria-pressed="${draft.day === todayKey(tz)}">Hoy</button>
      <button class="chip" data-day="${addDays(todayKey(tz), -1)}" aria-pressed="${draft.day === addDays(todayKey(tz), -1)}">Ayer</button>
      <button class="chip" data-open-date aria-label="Elegir otra fecha">
        ${icon('calendar')} <span data-date-label>${esc(fmtLong(draft.day))}</span>
      </button>
    </div>
    <input type="date" data-date value="${draft.day}" max="${todayKey(tz)}" tabindex="-1"
           aria-hidden="true" style="position:absolute;width:1px;height:1px;opacity:0;border:0;padding:0" />

    <button class="capture-slot" data-cap-toggle style="margin-top:12px">
      <span class="ph">${icon('camera')}</span>
      <span class="grow" data-cap-label>Adjuntar captura (opcional)</span>
      ${icon('chevron', 'chev')}
    </button>
    <input type="file" accept="image/*" capture="environment" data-file hidden />
    <div data-cap-preview style="margin-top:9px"></div>

    <div data-extra hidden>
      <div class="field">
        <label class="field-label" for="tx-account">Cuenta</label>
        <select class="select" id="tx-account" data-account>
          ${state.accounts.map((a) => `<option value="${esc(a.id)}" ${a.id === draft.accountId ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}
        </select>
      </div>
      <div class="field">
        <label class="field-label" for="tx-note">Nota</label>
        <input class="input" id="tx-note" data-note maxlength="240" placeholder="Ej. almuerzo con el equipo"
               value="${esc(draft.note)}" enterkeyhint="done" />
      </div>
      <div class="field" style="padding-bottom:14px">
        <span class="field-label">Tasa aplicada</span>
        <div class="seg" data-rateseg style="max-width:260px">
          <button data-rate="bcv" aria-selected="${draft.rateSource === 'bcv'}">BCV</button>
          <button data-rate="binance" aria-selected="${draft.rateSource === 'binance'}">Binance</button>
        </div>
      </div>
    </div>

    <button class="link" data-more style="margin:14px auto 2px;display:flex;justify-content:center">Más opciones</button>
    <div style="height:10px"></div>
  `;

  const sheet = openSheet({
    title: editing ? 'Editar movimiento' : 'Nuevo movimiento',
    body,
    foot: `
      <button class="btn btn-primary btn-block" data-save>${editing ? 'Guardar cambios' : 'Guardar'}</button>
      <div style="text-align:center;margin-top:8px;font-size:11.5px;color:var(--text-3)" data-foot-note></div>
    `,
    onMount(root, api) {
      const amtEl = root.querySelector('[data-amount]');
      const convEl = root.querySelector('[data-conv]');
      const chipsEl = root.querySelector('[data-chips]');
      const curBtn = root.querySelector('[data-cur]');
      const extra = root.querySelector('[data-extra]');
      const footNote = root.querySelector('[data-foot-note]');
      const saveBtn = root.querySelector('[data-save]');
      const dateLabel = root.querySelector('[data-date-label]');
      const dateInput = root.querySelector('[data-date]');
      const rateSeg = root.querySelector('[data-rateseg]');

      function renderChips() {
        const list = catsOf(draft.kind);
        if (!list.some((c) => c.id === draft.categoryId)) draft.categoryId = list[0]?.id;
        chipsEl.innerHTML = list.map((c) => `
          <button class="chip" data-cat="${esc(c.id)}" aria-pressed="${c.id === draft.categoryId}">
            <span>${glyph(c.icon)}</span>${esc(c.name)}
          </button>`).join('');
      }

      function cents() { return rawToCents(draft.raw); }

      function renderAmount() {
        const v = cents();
        amtEl.textContent = formatRaw(draft.raw);
        amtEl.classList.toggle('is-zero', v === 0);
        curBtn.textContent = draft.currency === 'USD' ? '$' : 'Bs';

        const rate = rateInfo.rate;
        if (!rate) {
          convEl.innerHTML = `Falta la tasa del día · <button class="link" data-fix-rate style="font-size:12.5px">fijarla</button>`;
        } else if (draft.currency === 'USD') {
          convEl.innerHTML = `≈ <b>${fmtVes(convert(v, 'USD', 'VES', rate))}</b>`;
        } else {
          convEl.innerHTML = `≈ <b>${fmtUsd(convert(v, 'VES', 'USD', rate))}</b>`;
        }

        const srcLabel = draft.rateSource === 'bcv' ? 'BCV' : draft.rateSource === 'manual' ? 'manual' : 'Binance';
        footNote.textContent = rate
          ? `Tasa ${srcLabel}: ${fmtRate(rate)} Bs/USD · queda fija`
          : 'Configura la tasa para poder guardar';
        saveBtn.disabled = !(v > 0 && rate > 0);
        saveBtn.style.opacity = saveBtn.disabled ? '.45' : '1';
      }

      function pushKey(k) {
        haptic(6);
        draft.raw = appendKey(draft.raw, k);
        renderAmount();
      }

      // Mantener presionado el borrar limpia todo.
      let pressTimer = null;
      const startPress = (e) => {
        const back = e.target.closest?.('[data-key="back"]');
        if (!back) return;
        pressTimer = setTimeout(() => { draft.raw = ''; renderAmount(); haptic(16); }, 520);
      };
      const endPress = () => clearTimeout(pressTimer);
      root.addEventListener('pointerdown', startPress);
      root.addEventListener('pointerup', endPress);
      root.addEventListener('pointercancel', endPress);
      root.addEventListener('pointerleave', endPress);

      root.addEventListener('click', async (e) => {
        const key = e.target.closest('[data-key]');
        if (key) return pushKey(key.dataset.key);

        const kbtn = e.target.closest('[data-kind]');
        if (kbtn) {
          draft.kind = kbtn.dataset.kind;
          root.querySelectorAll('[data-kind]').forEach((b) => b.setAttribute('aria-selected', String(b === kbtn)));
          renderChips();
          renderAmount();
          return;
        }

        if (e.target.closest('[data-cur]')) {
          draft.currency = draft.currency === 'VES' ? 'USD' : 'VES';
          haptic(8);
          renderAmount();
          return;
        }

        const catBtn = e.target.closest('[data-cat]');
        if (catBtn) {
          draft.categoryId = catBtn.dataset.cat;
          chipsEl.querySelectorAll('[data-cat]').forEach((b) => b.setAttribute('aria-pressed', String(b === catBtn)));
          haptic(6);
          return;
        }

        if (e.target.closest('[data-open-date]')) {
          openDatePicker();
          return;
        }

        const dayBtn = e.target.closest('[data-day]');
        if (dayBtn) {
          draft.day = dayBtn.dataset.day;
          root.querySelectorAll('[data-day]').forEach((b) => b.setAttribute('aria-pressed', String(b === dayBtn)));
          dateLabel.textContent = fmtLong(draft.day);
          dateInput.value = draft.day;
          rateInfo = await resolveRate(draft.day, draft.rateSource);
          renderAmount();
          return;
        }

        const rateBtn = e.target.closest('[data-rate]');
        if (rateBtn) {
          draft.rateSource = rateBtn.dataset.rate;
          draft.rateTouched = true;
          rateSeg.querySelectorAll('[data-rate]').forEach((b) => b.setAttribute('aria-selected', String(b === rateBtn)));
          rateInfo = await resolveRate(draft.day, draft.rateSource);
          renderAmount();
          return;
        }

        if (e.target.closest('[data-more]')) {
          extra.hidden = !extra.hidden;
          e.target.closest('[data-more]').textContent = extra.hidden ? 'Más opciones' : 'Menos opciones';
          if (!extra.hidden) root.querySelector('.sheet-body').scrollTo({ top: 9999, behavior: 'smooth' });
          return;
        }

        if (e.target.closest('[data-cap-toggle]')) {
          const shot = await takePhoto(root.querySelector('[data-file]'));
          if (shot) await applyShot(shot);
          return;
        }

        if (e.target.closest('[data-remove-shot]')) {
          draft.shot = null;
          draft.removeShot = true;
          root.querySelector('[data-cap-preview]').innerHTML = '';
          root.querySelector('[data-cap-label]').textContent = 'Adjuntar captura (opcional)';
          return;
        }

        if (e.target.closest('[data-fix-rate]')) {
          openRateSheet();
          return;
        }

        if (e.target.closest('[data-save]')) {
          await save();
        }
      });

      /** Abre el selector nativo del sistema sin mostrar el control. */
      function openDatePicker() {
        try {
          if (typeof dateInput.showPicker === 'function') {
            dateInput.showPicker();
            return;
          }
        } catch (_) { /* algunos navegadores lo bloquean */ }
        dateInput.focus();
        dateInput.click();
      }

      dateInput.addEventListener('change', async () => {
        if (!dateInput.value) return;
        draft.day = dateInput.value;
        dateLabel.textContent = fmtLong(draft.day);
        root.querySelectorAll('[data-day]').forEach((b) => b.setAttribute('aria-pressed', 'false'));
        rateInfo = await resolveRate(draft.day, draft.rateSource);
        renderAmount();
      });

      root.querySelector('[data-account]').addEventListener('change', (e) => { draft.accountId = e.target.value; });
      root.querySelector('[data-note]').addEventListener('input', (e) => { draft.note = e.target.value; });

      /** Pinta la captura ya optimizada en el formulario. */
      async function applyShot(source) {
        if (!source) return;
        toast('Optimizando captura…', 'ok', 1200);
        try {
          const blob = await compressImage(source);
          draft.shot = blob;
          draft.removeShot = false;
          if (previewUrl) URL.revokeObjectURL(previewUrl);
          previewUrl = URL.createObjectURL(blob);
          root.querySelector('[data-cap-preview]').innerHTML = `
            <div class="capture-preview">
              <img src="${previewUrl}" alt="Captura adjunta" />
              <span class="grow">Captura lista · ${(blob.size / 1024).toFixed(0)} KB</span>
              <button class="icon-btn sm ghost" data-remove-shot aria-label="Quitar">${icon('close')}</button>
            </div>`;
          root.querySelector('[data-cap-label]').textContent = 'Cambiar captura';
        } catch (err) {
          console.error('[captura]', err);
          toast('No pudimos procesar la imagen', 'warn');
        }
      }

      root.querySelector('[data-file]').addEventListener('change', async (e) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        await applyShot(file);
      });

      async function save() {
        const v = cents();
        // Al editar, la tasa original manda: solo se recalcula si el usuario la
        // cambia a mano o mueve el movimiento a otro día.
        const rate = editing
          ? rateForEdit(tx, draft, rateInfo.rate)
          : rateInfo.rate;
        if (!(v > 0)) { toast('Escribe un monto', 'warn'); return; }
        if (!(rate > 0)) { toast('Falta la tasa del día', 'warn'); return; }

        saveBtn.disabled = true;
        try {
          if (editing) {
            await updateTx(tx.id, {
              kind: draft.kind,
              amountCents: v,
              currency: draft.currency,
              rate,
              rateSource: draft.rateSource,
              categoryId: draft.categoryId,
              accountId: draft.accountId,
              note: draft.note,
              day: draft.day
            });
            if (draft.shot) {
              await db.putShot(tx.id, draft.shot);
              const cur = await db.get('tx', tx.id);
              await db.saveTx({ ...cur, hasShot: true });
            } else if (draft.removeShot) {
              await db.delShot(tx.id);
              const cur = await db.get('tx', tx.id);
              await db.saveTx({ ...cur, hasShot: false });
            }
            toast('Movimiento actualizado');
          } else {
            await addTx({
              kind: draft.kind,
              amountCents: v,
              currency: draft.currency,
              rate,
              rateSource: draft.rateSource,
              categoryId: draft.categoryId,
              accountId: draft.accountId,
              note: draft.note,
              day: draft.day,
              shot: draft.shot
            });
            haptic(18);
            toast(`${draft.kind === 'income' ? 'Ingreso' : 'Gasto'} guardado · ${money(v, draft.currency)}`);
          }
          sheet.close();
        } catch (err) {
          console.error(err);
          saveBtn.disabled = false;
          toast(err.message || 'No se pudo guardar', 'warn');
        }
      }

      // Si la tasa cambia mientras el formulario está abierto (refresh en
      // segundo plano o tasa manual), se refleja al instante.
      unsubscribeRates = R.subscribe(async () => {
        rateInfo = await resolveRate(draft.day, draft.rateSource);
        renderAmount();
      });

      renderChips();
      renderAmount();
    },
    onClose() {
      unsubscribeRates?.();
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    }
  });

  return sheet;
}

/* ---------- Detalle de un movimiento ---------- */

export async function openTxDetail(tx) {
  const c = cat(tx.categoryId);
  const a = account(tx.accountId);
  const shot = await db.getShot(tx.id);
  let objectUrl = null;
  if (shot?.blob) objectUrl = URL.createObjectURL(shot.blob);

  const rateLabel = tx.rateSource === 'bcv' ? 'BCV' : tx.rateSource === 'manual' ? 'Manual' : 'Binance';

  openSheet({
    title: 'Detalle',
    body: `
      <div style="text-align:center;padding:6px 0 16px">
        <div class="tx-ico lg" style="width:56px;height:56px;margin:0 auto 10px;background:${c.color}1a;border-color:${c.color}33">${glyph(c.icon)}</div>
        <div class="num" style="font-size:30px;font-weight:720;letter-spacing:-.04em;color:${tx.kind === 'income' ? 'var(--income)' : 'var(--text)'}">
          ${tx.kind === 'income' ? '+' : '−'}${fmtVes(tx.amountVes)}
        </div>
        <div class="dim num" style="margin-top:4px">${fmtUsd(tx.amountUsd)} · tasa fija ${rateLabel} ${fmtRate(tx.rateUsed, 4)}</div>
        ${tx.currencyOriginal === 'USD' ? `<div class="dim" style="margin-top:3px;font-size:12px">Ingresado en dólares</div>` : ''}
      </div>

      <div class="settings-group">
        <div class="set-row"><span class="ic">${glyph(c.icon)}</span><span class="grow"><span class="t">${esc(c.name)}</span><span class="s">Categoría</span></span></div>
        <div class="set-row"><span class="ic">${glyph(a.icon)}</span><span class="grow"><span class="t">${esc(a.name)}</span><span class="s">Cuenta</span></span></div>
        <div class="set-row"><span class="ic">${icon('calendar')}</span><span class="grow"><span class="t">${esc(fmtLong(tx.day))}</span><span class="s">${esc(relativeDay(tx.day))}</span></span></div>
        ${tx.note ? `<div class="set-row"><span class="ic">${icon('note')}</span><span class="grow"><span class="t" style="white-space:normal">${esc(tx.note)}</span><span class="s">Nota</span></span></div>` : ''}
      </div>

      ${objectUrl ? `
        <div class="field">
          <span class="field-label">Captura</span>
          <img src="${objectUrl}" alt="Captura del pago" style="width:100%;border-radius:14px;border:1px solid var(--line)" />
        </div>` : ''}

      <div style="height:16px"></div>
    `,
    foot: `
      <div class="row" style="gap:8px">
        <button class="btn grow btn-danger" data-del>${icon('trash')} Borrar</button>
        <button class="btn grow btn-primary" data-edit>${icon('edit')} Editar</button>
      </div>`,
    onMount(root, api) {
      root.querySelector('[data-edit]').addEventListener('click', () => {
        api.close();
        setTimeout(() => openTxSheet({ tx }), 180);
      });
      root.querySelector('[data-del]').addEventListener('click', async () => {
        const ok = await confirmSheet({
          title: '¿Borrar movimiento?',
          message: `Se eliminará ${fmtVes(tx.amountVes)} de ${c.name}. Esta acción no se puede deshacer.`,
          confirm: 'Borrar'
        });
        if (!ok) return;
        await db.deleteTx(tx.id);
        haptic(20);
        toast('Movimiento borrado');
        api.close();
      });
    },
    onClose() { if (objectUrl) URL.revokeObjectURL(objectUrl); }
  });
}

/* ---------- Hoja de tasa ---------- */

export async function openRateSheet() {
  const st = R.state;
  const today = todayKey(state.settings.tz);
  const coverage = await R.coverage();

  // Diferencia real entre el BCV y lo que se consigue en Binance.
  const gapPct = st.bcv > 0 && st.binance > 0
    ? ((st.binance - st.bcv) / st.bcv) * 100
    : 0;

  openSheet({
    title: 'Tasa del día',
    body: `
      <p style="font-size:12.8px;line-height:1.55;color:var(--text-2);padding-bottom:14px">
        Lo ya registrado no se toca: cada movimiento conserva la tasa con la que se
        guardó. Lo que elijas aquí aplica a los <b style="color:var(--text)">movimientos nuevos</b>.
      </p>

      <div class="field" style="margin-top:0">
        <span class="field-label">¿Cuál uso al registrar?</span>
        <div class="seg" data-applyseg>
          <button data-apply-src="bcv" aria-selected="${state.settings.rateSource === 'bcv'}">BCV</button>
          <button data-apply-src="binance" aria-selected="${state.settings.rateSource === 'binance'}">Binance</button>
        </div>
      </div>

      <div class="field">
        <label class="field-label" for="r-bcv">BCV (Bs por USD)</label>
        <input class="input num" id="r-bcv" data-bcv inputmode="decimal" placeholder="0,00" value="${esc(fmtRateInput(st.bcv))}" />
      </div>
      <div class="field">
        <label class="field-label" for="r-bin">Binance P2P (Bs por USD)</label>
        <input class="input num" id="r-bin" data-bin inputmode="decimal" placeholder="0,00" value="${esc(fmtRateInput(st.binance))}" />
      </div>

      ${gapPct ? `<div class="dim" style="font-size:12px;margin-top:8px">
        Binance está <b style="color:${gapPct > 0 ? 'var(--warn)' : 'var(--income)'}">${gapPct > 0 ? '+' : ''}${gapPct.toFixed(1)}%</b>
        ${gapPct > 0 ? 'por encima' : 'por debajo'} del BCV · spread P2P ${st.spreadPct.toFixed(2)}%
      </div>` : ''}

      <div class="settings-group" style="margin-top:16px">
        <div class="set-row" data-refresh-rows>
          <span class="ic">${icon('refresh')}</span>
          <span class="grow"><span class="t">Actualizar ahora</span>
          <span class="s">${st.fetchedAt ? `Última: ${esc(R.ageLabel(st.fetchedAt))}` : 'Sin datos todavía'}</span></span>
        </div>
        <div class="set-row">
          <span class="ic">${icon('calendar')}</span>
          <span class="grow"><span class="t">Tasas guardadas</span><span class="s">${coverage.count} día(s)${coverage.from ? ` · desde ${esc(coverage.from)}` : ''}</span></span>
        </div>
      </div>

      <p class="dim" style="font-size:11.5px;line-height:1.5;margin:14px 0 6px">
        Sin internet, Cuánto usa la última tasa guardada y lo marca. Puedes escribir una
        tasa a mano cuando la necesites.
      </p>
      <div style="height:8px"></div>
    `,
    foot: `
      <div class="row" style="gap:8px">
        <button class="btn grow" data-cancel>Cancelar</button>
        <button class="btn grow btn-primary" data-save-rate>Guardar tasa</button>
      </div>`,
    onMount(root, api) {
      let applySrc = state.settings.rateSource === 'bcv' ? 'bcv' : 'binance';

      root.querySelectorAll('[data-apply-src]').forEach((btn) => {
        btn.addEventListener('click', () => {
          applySrc = btn.dataset.applySrc;
          root.querySelectorAll('[data-apply-src]').forEach((b) => {
            b.setAttribute('aria-selected', String(b === btn));
          });
        });
      });

      root.querySelector('[data-refresh-rows]').addEventListener('click', async () => {
        toast('Buscando tasas…', 'ok', 1200);
        await R.refresh({ force: true });
        api.close();
        setTimeout(openRateSheet, 200);
      });

      root.querySelector('[data-save-rate]').addEventListener('click', async () => {
        const parse = (v) => {
          const s = String(v || '').trim().replace(/\./g, '').replace(',', '.');
          const n = Number(s);
          return Number.isFinite(n) && n > 0 ? n : 0;
        };
        const bcv = parse(root.querySelector('[data-bcv]').value);
        const bin = parse(root.querySelector('[data-bin]').value);
        if (!bcv && !bin) { toast('Escribe al menos una tasa', 'warn'); return; }

        // Si eligió una fuente sin número, se cambia a la que sí tiene.
        if (applySrc === 'bcv' && !bcv) applySrc = 'binance';
        if (applySrc === 'binance' && !bin) applySrc = 'bcv';

        await R.setManual(today, { bcv, binance: bin });
        await saveSettings({ rateSource: applySrc });
        toast(`Tasa guardada · se aplica ${applySrc === 'bcv' ? 'BCV' : 'Binance'}`);
        api.close();
      });
    }
  });
}
