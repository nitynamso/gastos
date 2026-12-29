/* Hojas (bottom sheets) de la app: registro rápido, tasa y detalle. */

import { state, cat, catsOf, addTx, updateTx, account, saveSettings, rateForEdit, addDebt, updateDebt, deleteDebt, payDebt, unpayDebt, normalizeDebt, debtPaidCents, debtRemainingCents, removeDebtPayment, getDebt,
  listServices, addService, updateService, listSubs, addSub, updateSub, deleteSub, listSlots, listSales, slotName, updateSlot, deleteSlot, setSalePhone, addGoal, listGoals, normalizeGoal, goalSavedCents, goalLeftCents, goalProgress, addToGoal, deleteGoal, activeSaleOf, sellSlot, renewSale, releaseSale, paySale, saleStatus, daysToDue } from './store.js';
import { db } from './lib/db.js';
import { todayKey, addDays, relativeDay, fmtLong, dueLabel, addPeriod } from './lib/dates.js';
import { fmtUsd, fmtVes, fmtRate, fmtRateInput, fmtMoney, convert, parseAmountToCents, centsToPlain, centsToDisplay } from './lib/money.js';
import { appendKey, appendOp, formatRaw, rawToCents, centsToRaw } from './lib/input.js';
import { evaluate, hasOperator, tokenize, formatExpr } from './lib/calc.js';
import { waPhone, prettyPhone } from './lib/phone.js';
import { getSession, cloudLogin, cloudRegister, cloudLogout, uploadBackup, downloadBackup, cloudBaseUrl } from './lib/cloud.js';
import { parseQuickBatch, suggestCategories, lastWord } from './lib/quick.js';
import { computeFrequent } from './lib/frequent.js';
import { recognizeText, ocrAvailable } from './lib/ocr.js';
import { parseReceipt } from './lib/receipt.js';
import { analyzeReceipt, refineReceipt, toJpegBase64, getKey as getAiKey } from './lib/ai.js';
import { getRules, learnFromDiff, mergeRules, saveRules } from './lib/learn.js';
import { esc, icon, glyph, openSheet, toast, haptic, confirmSheet, money } from './ui.js';
import { refresh } from './router.js';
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
    /** true solo si el usuario tocó una categoría a mano. */
    categoryTouched: false,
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
  let lastOcrText = '';

  // Lo que se repite (últimos 90 días), para repetirlo en un toque.
  const recent90 = await db.listTx({ start: addDays(todayKey(tz), -90), end: todayKey(tz) });
  const freq = {
    expense: computeFrequent(recent90, { kind: 'expense', limit: 5 }),
    income: computeFrequent(recent90, { kind: 'income', limit: 5 })
  };

  // ¿Hay clave de DeepSeek para ofrecer "Ordenar con IA"?
  const aiReady = !!(await getAiKey());
  // Lo que ya corrigió antes: se aplica solo y se le recuerda al modelo.
  let aiRules = aiReady ? await getRules() : [];

  const body = `
    <div class="kind-toggle" role="tablist" aria-label="Tipo de movimiento" style="margin-bottom:4px">
      <button role="tab" data-kind="expense" aria-selected="${draft.kind === 'expense'}">Gasto</button>
      <button role="tab" data-kind="income" aria-selected="${draft.kind === 'income'}">Ingreso</button>
    </div>

    <div class="amount-display">
      <div class="amount-expr num" data-expr style="display:none"></div>
      <div class="amount-line">
        <span class="num amount-val is-zero" data-amount>0</span>
      </div>
      <div class="seg accent cur-switch" data-cur-switch data-single role="group" aria-label="¿En qué moneda es el monto?">
        <button data-cur="VES" aria-selected="${draft.currency === 'VES'}">Bs</button>
        <button data-cur="USD" aria-selected="${draft.currency === 'USD'}">$</button>
      </div>
      <div class="amount-conv" data-conv></div>
    </div>

    ${editing ? `
    <button class="capture-slot" data-cap-toggle data-single style="margin-top:4px">
      <span class="ph">${icon('camera')}</span>
      <span class="grow" data-cap-label>${ocrAvailable() ? 'Escanear el recibo' : 'Adjuntar captura (opcional)'}</span>
      ${icon('chevron', 'chev')}
    </button>` : ''}
    <input type="file" accept="image/*" capture="environment" data-file hidden />
    <div data-cap-preview style="margin-top:9px"></div>
    <div data-ocr class="dim" style="font-size:11px;line-height:1.45;margin-top:6px"></div>
    ${aiReady ? `<button class="btn btn-sm" data-ai-order style="display:none;margin-top:10px">
      ${icon('spark')} Ordenar con IA
    </button>` : ''}

    ${editing ? '' : `
    <div class="field" style="margin:8px 0 6px">
      <div style="position:relative">
        <input class="input" data-quick autocomplete="off" spellcheck="false" enterkeyhint="done"
               placeholder="${ocrAvailable() ? 'O escribí… o escaneá el recibo' : 'O escribí: 35k mercado, 20$ cena'}"
               style="padding-right:48px" />
        <button type="button" data-cap-toggle aria-label="${ocrAvailable() ? 'Escanear el recibo' : 'Adjuntar captura'}"
                style="position:absolute;right:6px;top:50%;transform:translateY(-50%);width:36px;height:36px;
                       border-radius:11px;display:grid;place-items:center;color:var(--accent);background:var(--accent-soft)">
          ${icon('camera')}
        </button>
      </div>
      <div class="chips" data-sugg style="display:none;margin-top:8px"></div>
      <div class="settings-group" data-batch style="display:none;margin-top:8px"></div>
      <div data-ai-refine style="display:none;margin-top:10px">
        <div style="position:relative">
          <input class="input" data-refine autocomplete="off" spellcheck="false" enterkeyhint="send"
                 placeholder='Corregí: "la galleta es personal, lo de Aurora es ingreso"'
                 style="padding-right:42px" />
          <span style="position:absolute;right:13px;top:50%;transform:translateY(-50%);color:var(--text-3);display:flex;pointer-events:none">
            ${icon('spark')}
          </span>
        </div>
        <div class="dim" data-refine-note style="font-size:11px;margin-top:6px;line-height:1.45">
          Hablale normal: reacomoda la lista sin volver a leer la foto.
        </div>
      </div>
    </div>`}

    <div class="field" data-single data-freq-wrap style="margin-top:2px;margin-bottom:0">
      <span class="field-label">Frecuentes</span>
      <div class="chips" data-freq-list></div>
    </div>

    <div class="field" data-single style="margin-top:6px;margin-bottom:2px">
      <div class="chips" data-chips></div>
    </div>

    <div class="keypad" data-single role="group" aria-label="Teclado numérico con operaciones">
      ${['7','8','9'].map((d) => `<button class="key" data-key="${d}">${d}</button>`).join('')}
      <button class="key op" data-key="/" aria-label="Dividir">÷</button>
      ${['4','5','6'].map((d) => `<button class="key" data-key="${d}">${d}</button>`).join('')}
      <button class="key op" data-key="*" aria-label="Multiplicar">×</button>
      ${['1','2','3'].map((d) => `<button class="key" data-key="${d}">${d}</button>`).join('')}
      <button class="key op" data-key="-" aria-label="Restar">−</button>
      <button class="key" data-key="," aria-label="Coma decimal">,</button>
      <button class="key" data-key="0">0</button>
      <button class="key aux" data-key="back" aria-label="Borrar (mantén para limpiar)">${icon('back')}</button>
      <button class="key op" data-key="+" aria-label="Sumar">+</button>
    </div>

    <div class="chips" data-single style="margin-top:10px">
      <button class="chip" data-day="${todayKey(tz)}" aria-pressed="${draft.day === todayKey(tz)}">Hoy</button>
      <button class="chip" data-day="${addDays(todayKey(tz), -1)}" aria-pressed="${draft.day === addDays(todayKey(tz), -1)}">Ayer</button>
      <button class="chip" data-open-date aria-label="Elegir otra fecha">
        ${icon('calendar')} <span data-date-label>${esc(fmtLong(draft.day))}</span>
      </button>
    </div>
    <input type="date" data-date data-single value="${draft.day}" max="${todayKey(tz)}" tabindex="-1"
           aria-hidden="true" style="position:absolute;width:1px;height:1px;opacity:0;border:0;padding:0" />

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
          <button data-rate="binance" aria-selected="${draft.rateSource === 'binance'}">Promedio</button>
        </div>
      </div>
    </div>

    <button class="link" data-more data-single style="margin:14px auto 2px;display:flex;justify-content:center">Más opciones</button>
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
      const exprEl = root.querySelector('[data-expr]');
      const convEl = root.querySelector('[data-conv]');
      const chipsEl = root.querySelector('[data-chips]');
      const curSwitch = root.querySelector('[data-cur-switch]');
      const extra = root.querySelector('[data-extra]');
      const footNote = root.querySelector('[data-foot-note]');
      const saveBtn = root.querySelector('[data-save]');
      const dateLabel = root.querySelector('[data-date-label]');
      const dateInput = root.querySelector('[data-date]');
      const rateSeg = root.querySelector('[data-rateseg]');
      const quickEl = root.querySelector('[data-quick]');

      function renderChips() {
        const list = catsOf(draft.kind);
        if (!list.some((c) => c.id === draft.categoryId)) draft.categoryId = list[0]?.id;
        chipsEl.innerHTML = list.map((c) => `
          <button class="chip" data-cat="${esc(c.id)}" aria-pressed="${c.id === draft.categoryId}">
            <span>${glyph(c.icon)}</span>${esc(c.name)}
          </button>`).join('');
      }

      function cents() {
        const res = evaluate(draft.raw, { rate: rateInfo.rate, target: draft.currency, base: draft.currency });
        return res.ok ? res.cents : 0;
      }

      /** Deja visible la categoría elegida cuando la fila está scrolleada. */
      function revealCategory() {
        const chip = chipsEl.querySelector(`[data-cat="${draft.categoryId}"]`);
        try { chip?.scrollIntoView({ block: 'nearest', inline: 'center' }); } catch (_) { /* noop */ }
      }

      let isBatchMode = false;

      function renderAmount() {
        if (isBatchMode) return; // el total del lote manda

        const res = evaluate(draft.raw, { rate: rateInfo.rate, target: draft.currency, base: draft.currency });
        const conOperadores = hasOperator(draft.raw);
        const v = res.ok ? res.cents : 0;

        // Con operadores se muestra el resultado grande y la cuenta arriba.
        amtEl.textContent = conOperadores
          ? (res.ok ? fmtMoney(v, draft.currency) : '—')
          : formatRaw(draft.raw);
        amtEl.classList.toggle('is-zero', v === 0);

        if (exprEl) {
          if (conOperadores) {
            exprEl.style.display = '';
            exprEl.textContent = res.ok
              ? `${formatExpr(tokenize(draft.raw, draft.currency), draft.currency)} =`
              : `${formatExpr(tokenize(draft.raw, draft.currency), draft.currency)} → ${res.error}`;
          } else {
            exprEl.style.display = 'none';
          }
        }

        curSwitch.querySelectorAll('[data-cur]').forEach((b) => {
          b.setAttribute('aria-selected', String(b.dataset.cur === draft.currency));
        });

        const rate = rateInfo.rate;
        if (!rate) {
          convEl.innerHTML = `Falta la tasa del día · <button class="link" data-fix-rate style="font-size:12.5px">fijarla</button>`;
        } else if (draft.currency === 'USD') {
          convEl.innerHTML = `≈ <b>${fmtVes(convert(v, 'USD', 'VES', rate))}</b>`;
        } else {
          convEl.innerHTML = `≈ <b>${fmtUsd(convert(v, 'VES', 'USD', rate))}</b>`;
        }

        const srcLabel = draft.rateSource === 'bcv' ? 'BCV' : draft.rateSource === 'manual' ? 'manual' : 'Promedio';
        footNote.textContent = rate
          ? `Tasa ${srcLabel}: ${fmtRate(rate)} Bs/USD · queda fija`
          : 'Configura la tasa para poder guardar';
        saveBtn.disabled = !(v > 0 && rate > 0);
        saveBtn.style.opacity = saveBtn.disabled ? '.45' : '1';
      }

      function pushKey(k) {
        haptic(6);
        // Los operadores llevan cuenta propia: no se pueden repetir ni abrir.
        draft.raw = ['+', '-', '*', '/'].includes(k)
          ? appendOp(draft.raw, k)
          : appendKey(draft.raw, k);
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
          renderFreq();
          renderAmount();
          return;
        }

        // "Lo de siempre": rellena la hoja con ese movimiento.
        const freqBtn = e.target.closest('[data-freq]');
        if (freqBtn) {
          const item = (freq[draft.kind] || []).find((f) => f.key === freqBtn.dataset.freq);
          if (item) {
            draft.raw = centsToRaw(item.amountCents);
            draft.currency = item.currency;
            draft.categoryId = item.categoryId;
            draft.categoryTouched = true;
            draft.note = item.note;
            const noteEl = root.querySelector('[data-note]');
            if (noteEl) noteEl.value = item.note;
            if (quickEl) quickEl.value = '';
            haptic(10);
            renderChips();
            revealCategory();
            renderQuick(false);
          }
          return;
        }

        const curBtn = e.target.closest('[data-cur]');
        if (curBtn) {
          if (curBtn.dataset.cur === draft.currency) return;

          // Si venía escribiendo un número en la otra moneda, se marca para poder
          // resolver después "1000 Bs + 5 $".
          const ultimo = draft.raw.slice(-1);
          if (draft.raw && !['+', '-', '*', '/', 'b', 'd'].includes(ultimo)) {
            draft.raw += draft.currency === 'VES' ? 'b' : 'd';
          }

          draft.currency = curBtn.dataset.cur;
          haptic(8);
          renderAmount();
          return;
        }

        const catBtn = e.target.closest('[data-cat]');
        if (catBtn) {
          draft.categoryId = catBtn.dataset.cat;
          draft.categoryTouched = true;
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
          root.querySelector('[data-ocr]').textContent = '';
          const label = root.querySelector('[data-cap-label]');
          if (label) label.textContent = ocrAvailable() ? 'Escanear el recibo' : 'Adjuntar captura (opcional)';
          const aiBtn = root.querySelector('[data-ai-order]');
          if (aiBtn) aiBtn.style.display = 'none';
          return;
        }

        // "Ordenar con IA": manda la foto al modelo y arma la lista.
        const aiBtn = e.target.closest('[data-ai-order]');
        if (aiBtn) {
          await orderWithAi(aiBtn);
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
          const etiqueta = root.querySelector('[data-cap-label]');
          if (etiqueta) etiqueta.textContent = ocrAvailable() ? 'Cambiar foto' : 'Cambiar captura';

          await readReceipt(blob);

          // Con foto adjunta ya se puede ofrecer el ordenamiento por IA.
          const aiBtn = root.querySelector('[data-ai-order]');
          if (aiBtn) aiBtn.style.display = '';
        } catch (err) {
          console.error('[captura]', err);
          toast('No pudimos procesar la imagen', 'warn');
        }
      }

      /**
       * Lee el total del recibo con el OCR y prellena el monto.
       * Solo existe en el APK; en la web no hace nada.
       */
      async function readReceipt(blob) {
        if (!ocrAvailable()) return;

        const ocrEl = root.querySelector('[data-ocr]');
        if (ocrEl) ocrEl.textContent = 'Leyendo el recibo…';

        const { text, error } = await recognizeText(blob);
        lastOcrText = text || '';
        const parsed = text ? parseReceipt(text) : null;

        if (parsed && parsed.amountCents > 0) {
          draft.raw = centsToRaw(parsed.amountCents);
          if (parsed.currency) draft.currency = parsed.currency;

          // El comercio va a la nota si el usuario no escribió una.
          if (parsed.merchant && !draft.note) {
            draft.note = parsed.merchant;
            const noteEl = root.querySelector('[data-note]');
            if (noteEl) noteEl.value = parsed.merchant;
          }

          renderAmount();
          haptic(12);
          if (ocrEl) ocrEl.innerHTML = `${icon('check')} Leí: <b>${esc(parsed.line)}</b>`;
          toast(`Recibo leído · ${fmtMoney(parsed.amountCents, parsed.currency)}`);
        } else {
          if (ocrEl) ocrEl.textContent = error
            ? `No pude leer la foto (${error})`
            : 'No encontré un total en la foto · escribilo a mano';
          toast('No pude leer el monto del recibo', 'warn');
        }
      }

      root.querySelector('[data-file]').addEventListener('change', async (e) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        await applyShot(file);
      });

      async function save() {
        if (isBatchMode) return saveBatch();

        const v = cents();
        // Al editar, la tasa original manda: solo se recalcula si el usuario la
        // cambia a mano o mueve el movimiento a otro día.
        const rate = editing
          ? rateForEdit(tx, draft, rateInfo.rate)
          : rateInfo.rate;
        // La cuenta escrita puede estar mal (negativa, dividida por cero, o
        // mezclando monedas sin tasa): se dice qué pasa en vez de un genérico.
        const cuenta = evaluate(draft.raw, { rate: rateInfo.rate, target: draft.currency, base: draft.currency });
        if (!cuenta.ok) { toast(`La cuenta no cierra: ${cuenta.error}`, 'warn'); return; }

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

      /* ---------- Entrada por texto: uno o varios movimientos ---------- */

      const suggEl = root.querySelector('[data-sugg]');
      const batchEl = root.querySelector('[data-batch]');
      const singleEls = [...root.querySelectorAll('[data-single]')]
        .map((el) => ({ el, display: el.style.display }));
      let batchEntries = [];
      let aiRaw = null;
      let qTimer = null;
      let suggBusy = false;

      const allCats = () => [...catsOf('expense'), ...catsOf('income')];

      function setBatchMode(on) {
        isBatchMode = on;
        // Se guarda el display original de cada uno: algunos traen display:flex
        // en el style y ponerlo en '' lo borraría al volver.
        singleEls.forEach(({ el, display }) => { el.style.display = on ? 'none' : display; });
        batchEl.style.display = on ? '' : 'none';
        if (!on) { batchEl.innerHTML = ''; renderFreq(); }

        // El botón de IA vive fuera de [data-single] porque arranca oculto.
        const aiBtn = root.querySelector('[data-ai-order]');
        if (aiBtn) aiBtn.style.display = on || !draft.shot ? 'none' : '';

        // El campo para corregir con palabras solo tiene sentido sobre una
        // lista que armó el modelo.
        const refineEl = root.querySelector('[data-ai-refine]');
        if (refineEl) {
          refineEl.style.display = on && aiRaw ? '' : 'none';
          if (!on) {
            const input = refineEl.querySelector('[data-refine]');
            if (input) input.value = '';
          }
        }
      }

      /** Chips de "lo de siempre", según el tipo (gasto o ingreso). */
      function renderFreq() {
        const wrap = root.querySelector('[data-freq-wrap]');
        const el = root.querySelector('[data-freq-list]');
        if (!wrap || !el) return;

        const items = freq[draft.kind] || [];
        if (!items.length) {
          wrap.style.display = 'none';
          el.innerHTML = '';
          return;
        }

        wrap.style.display = '';
        el.innerHTML = items.map((f) => {
          const c = cat(f.categoryId);
          const label = f.note || c.name;
          const amount = f.amountCents % 100 === 0
            ? fmtMoney(f.amountCents, f.currency, { decimals: 0 })
            : fmtMoney(f.amountCents, f.currency);
          return `<button class="chip" data-freq="${esc(f.key)}">
            <span>${glyph(c.icon)}</span>${esc(label)}<span class="n">${esc(amount)}</span>
          </button>`;
        }).join('');
      }

      function renderSuggestions() {
        if (!quickEl) return;
        const tail = lastWord(quickEl.value);
        const hits = tail ? suggestCategories(tail.word, catsOf(draft.kind)) : [];

        // Si ya está escrito el nombre completo no hay nada que sugerir.
        const exact = hits.length === 1 && hits[0].name.toLowerCase() === tail.word.toLowerCase();

        if (!hits.length || exact) {
          suggEl.style.display = 'none';
          suggEl.innerHTML = '';
          return;
        }
        suggEl.style.display = '';
        suggEl.innerHTML = hits.slice(0, 8).map((c) => `
          <button class="chip" data-complete="${esc(c.id)}">
            <span>${glyph(c.icon)}</span>${esc(c.name)}
          </button>`).join('');
      }

      /** Si lo escrito encaja con una sola categoría, se completa sola. */
      function autocomplete() {
        if (!quickEl) return;
        const tail = lastWord(quickEl.value);
        if (!tail) return;
        const hits = suggestCategories(tail.word, catsOf(draft.kind));
        if (hits.length !== 1) return;
        const name = hits[0].name;
        if (quickEl.value.slice(tail.at) === name) return;
        quickEl.value = quickEl.value.slice(0, tail.at) + name;
      }

      async function applySingle(parsed, withNote) {
        if (!parsed.amountCents && !parsed.categoryId && !parsed.day && !parsed.currency && !parsed.kind) return;

        if (parsed.kind && parsed.kind !== draft.kind) {
          draft.kind = parsed.kind;
          root.querySelectorAll('[data-kind]').forEach((b) => {
            b.setAttribute('aria-selected', String(b.dataset.kind === draft.kind));
          });
          renderChips();
        }

        if (parsed.amountCents > 0) draft.raw = centsToRaw(parsed.amountCents);
        if (parsed.currency) draft.currency = parsed.currency;

        if (parsed.day && parsed.day !== draft.day) {
          draft.day = parsed.day;
          dateLabel.textContent = fmtLong(draft.day);
          dateInput.value = draft.day;
          root.querySelectorAll('[data-day]').forEach((b) => {
            b.setAttribute('aria-pressed', String(b.dataset.day === draft.day));
          });
          rateInfo = await resolveRate(draft.day, draft.rateSource);
        }

        if (parsed.categoryId) {
          const list = catsOf(draft.kind);
          // Si la categoría adivinada no existe en este tipo, se respeta la actual.
          if (list.some((c) => c.id === parsed.categoryId)) {
            draft.categoryId = parsed.categoryId;
            chipsEl.querySelectorAll('[data-cat]').forEach((b) => {
              b.setAttribute('aria-pressed', String(b.dataset.cat === draft.categoryId));
            });
          }
        }

        // La nota se aplica al confirmar, no mientras se escribe: si no,
        // quedarían pedazos de palabra a medio tipear.
        if (withNote) {
          draft.note = parsed.note;
          const noteEl = root.querySelector('[data-note]');
          if (noteEl) noteEl.value = parsed.note;
        }

        renderAmount();
      }

      /** Lista de lo que se va a guardar cuando hay más de un movimiento. */
      function renderBatch(entries, leftovers, hint = '') {
        const rate = rateInfo.rate || 0;
        // Categoría de reserva: la que eligió a mano, o "Otros" si no tocó nada.
        const fallbackCat = draft.categoryTouched ? draft.categoryId : 'c-other';
        let ves = 0;
        let usd = 0;

        for (const e of entries) {
          const cur = e.currency || draft.currency;
          if (cur === 'USD') {
            ves += convert(e.amountCents, 'USD', 'VES', rate);
            usd += e.amountCents;
          } else {
            ves += e.amountCents;
            usd += convert(e.amountCents, 'VES', 'USD', rate);
          }
        }

        amtEl.textContent = centsToDisplay(ves);
        amtEl.classList.remove('is-zero');
        convEl.innerHTML = rate > 0
          ? `≈ <b>${fmtUsd(usd)}</b> · ${entries.length} movimiento${entries.length === 1 ? '' : 's'}`
          : `${entries.length} movimiento${entries.length === 1 ? '' : 's'} · falta la tasa`;

        const hintRow = hint
          ? `<div class="set-row">
               <span class="ic" style="color:var(--accent)">${icon('spark')}</span>
               <span class="grow">
                 <span class="t">${esc(hint)}</span>
                 <span class="s">Revisá antes de guardar</span>
               </span>
             </div>`
          : '';

        batchEl.innerHTML = hintRow + entries.map((e) => {
          // Si el movimiento no trae categoría, se muestra la de reserva: es la
          // que se va a guardar.
          const c = cat(e.categoryId || fallbackCat);
          const cur = e.currency || draft.currency;
          const day = e.day || todayKey(tz);
          const when = day === todayKey(tz) ? '' : ` · ${relativeDay(day)}`;
          return `
            <div class="set-row">
              <span class="ic">${glyph(c.icon)}</span>
              <span class="grow">
                <span class="t">${esc(e.note || c.name)}</span>
                <span class="s">${esc(c.name)}${esc(when)}</span>
              </span>
              <span class="v num">${esc(fmtMoney(e.amountCents, cur))}</span>
            </div>`;
        }).join('') + (leftovers.length
          ? `<div class="set-row">
               <span class="ic" style="color:var(--warn)">${icon('alert')}</span>
               <span class="grow">
                 <span class="t">No entendí</span>
                 <span class="s" style="white-space:normal">${esc(leftovers.join(' · '))}</span>
               </span>
             </div>`
          : '');

        saveBtn.disabled = !(rate > 0) || !entries.length;
        saveBtn.style.opacity = saveBtn.disabled ? '.45' : '1';
      }

      async function renderQuick(withNote) {
        if (!quickEl) return;
        renderSuggestions();

        const text = quickEl.value.trim();
        if (!text) {
          batchEntries = [];
          setBatchMode(false);
          saveBtn.textContent = editing ? 'Guardar cambios' : 'Guardar';
          renderAmount();
          return;
        }

        const { entries, leftovers } = parseQuickBatch(text, {
          today: todayKey(tz),
          cats: allCats()
        });

        const many = entries.length >= 2 || (entries.length >= 1 && leftovers.length >= 1);

        if (many) {
          batchEntries = entries;
          setBatchMode(true);
          renderBatch(entries, leftovers);
          saveBtn.textContent = `Guardar ${entries.length}`;
          // Con varios movimientos la sugerencia de categoría no aplica.
          suggEl.style.display = 'none';
          suggEl.innerHTML = '';
          return;
        }

        batchEntries = [];
        setBatchMode(false);
        saveBtn.textContent = editing ? 'Guardar cambios' : 'Guardar';
        if (entries.length === 1) await applySingle(entries[0], withNote);
        else renderAmount();
      }

      /** Carga en la lista de lote lo que devolvió el modelo. */
      function applyAiItems(items, meta) {
        aiRaw = meta?.raw || aiRaw;

        batchEntries = items.map((it) => ({
          amountCents: it.amountCents,
          currency: it.currency || draft.currency,
          categoryId: it.categoryId,
          kind: it.kind || draft.kind,
          note: it.note,
          day: todayKey(tz)
        }));

        setBatchMode(true);
        renderBatch(batchEntries, [], meta?.merchant ? `Recibo de ${meta.merchant}` : 'Leído por IA');
        saveBtn.textContent = `Guardar ${batchEntries.length}`;
        suggEl.style.display = 'none';
        suggEl.innerHTML = '';
      }

      /** Fase 3: el usuario corrige con sus palabras y se rehace la lista. */
      async function refineWithAi() {
        const input = root.querySelector('[data-refine]');
        const note = root.querySelector('[data-refine-note]');
        if (!input || !note) return;

        const said = input.value.trim();
        if (!said) return;
        if (!aiRaw) { toast('Primero ordená el recibo con IA', 'warn'); return; }

        input.disabled = true;
        note.textContent = 'Aplicando…';

        try {
          const res = await refineReceipt({
            raw: aiRaw,
            instruction: said,
            categories: allCats(),
            currency: draft.currency,
            rules: aiRules
          });

          if (!res.ok) {
            note.textContent = `No pude aplicarlo: ${res.error}`;
            return;
          }

          // Fase 4: si cambió la clasificación, se guarda para la próxima.
          const learned = learnFromDiff(aiRaw, res.raw);
          if (learned.length) {
            aiRules = await saveRules(mergeRules(aiRules, learned));
          }

          applyAiItems(res.data.items, { ...res.data, raw: res.raw });
          input.value = '';
          note.textContent = learned.length
            ? `Listo · aprendí ${learned.length === 1 ? '1 regla' : `${learned.length} reglas`} para la próxima`
            : 'Listo. Si falta algo, corregilo otra vez.';
          haptic(12);
        } catch (err) {
          console.error('[ia refine]', err);
          note.textContent = 'Falló la corrección';
        } finally {
          input.disabled = false;
          input.focus();
        }
      }

      /** Manda la foto al modelo y arma los movimientos para revisar. */
      async function orderWithAi(btn) {
        if (!draft.shot) { toast('Primero sacá la foto del recibo', 'warn'); return; }

        const original = btn.innerHTML;
        btn.disabled = true;
        btn.innerHTML = `${icon('clock')} Analizando…`;

        try {
          const imageBase64 = await toJpegBase64(draft.shot);
          const res = await analyzeReceipt({
            imageBase64,
            ocrText: lastOcrText,
            categories: allCats(),
            currency: draft.currency,
            rules: aiRules
          });

          if (!res.ok) {
            toast(`No pude ordenarlo: ${res.error}`, 'warn');
            return;
          }

          applyAiItems(res.data.items, { ...res.data, raw: res.raw });
          haptic(14);
          toast(`${res.data.items.length} movimiento${res.data.items.length === 1 ? '' : 's'} · revisá y guardá`);
        } catch (err) {
          console.error('[ia]', err);
          toast('Falló el análisis', 'warn');
        } finally {
          btn.disabled = false;
          btn.innerHTML = original;
        }
      }

      /** Guarda todos los movimientos del lote, cada uno con la tasa de su día. */
      async function saveBatch() {
        saveBtn.disabled = true;
        const fallbackCat = draft.categoryTouched ? draft.categoryId : 'c-other';
        try {
          const rates = new Map();
          for (const e of batchEntries) {
            const day = e.day || todayKey(tz);
            if (!rates.has(day)) rates.set(day, await resolveRate(day, draft.rateSource));
            const info = rates.get(day);
            if (!(info.rate > 0)) throw new Error('falta la tasa del día');

            await addTx({
              kind: e.kind || draft.kind,
              amountCents: e.amountCents,
              currency: e.currency || draft.currency,
              rate: info.rate,
              rateSource: draft.rateSource,
              categoryId: e.categoryId || fallbackCat,
              accountId: draft.accountId,
              note: e.note,
              day
            });
          }
          haptic(20);
          toast(`${batchEntries.length} movimiento${batchEntries.length === 1 ? '' : 's'} guardado${batchEntries.length === 1 ? '' : 's'}`);
          sheet.close();
        } catch (err) {
          console.error(err);
          saveBtn.disabled = false;
          toast(err.message || 'No se pudo guardar', 'warn');
        }
      }

      if (quickEl) {
        quickEl.addEventListener('input', () => {
          clearTimeout(qTimer);
          // Al escribir una coma ya se cierra el movimiento anterior: ahí sí
          // conviene completar la categoría.
          if (/,\s*$/.test(quickEl.value)) {
            autocomplete();
            renderQuick(true);
            return;
          }
          qTimer = setTimeout(() => renderQuick(false), 300);
        });

        quickEl.addEventListener('keydown', (e) => {
          if (e.key !== 'Enter') return;
          e.preventDefault();
          clearTimeout(qTimer);
          autocomplete();
          renderQuick(true);
        });

        quickEl.addEventListener('blur', () => {
          if (suggBusy) return; // estaba tocando una sugerencia
          clearTimeout(qTimer);
          autocomplete();
          renderQuick(true);
        });

        // Corrección por palabras sobre la lista que armó la IA.
        const refineElInput = root.querySelector('[data-refine]');
        refineElInput?.addEventListener('keydown', (e) => {
          if (e.key !== 'Enter') return;
          e.preventDefault();
          refineWithAi();
        });

        // Tocar una sugerencia completa la palabra.
        suggEl.addEventListener('pointerdown', () => {
          suggBusy = true;
          setTimeout(() => { suggBusy = false; }, 300);
        });

        suggEl.addEventListener('click', (e) => {
          const btn = e.target.closest('[data-complete]');
          if (!btn || !quickEl) return;
          const c = cat(btn.dataset.complete);
          const tail = lastWord(quickEl.value);
          if (!tail || !c) return;
          quickEl.value = quickEl.value.slice(0, tail.at) + c.name;
          quickEl.focus();
          renderQuick(true);
        });
      }

      renderChips();
      renderFreq();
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

  const rateLabel = tx.rateSource === 'bcv' ? 'BCV' : tx.rateSource === 'manual' ? 'Manual' : 'Promedio';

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

      ${shotUrl ? `
        <div class="field">
          <span class="field-label">Captura</span>
          <img src="${shotUrl}" alt="Captura de la deuda" style="width:100%;border-radius:14px;border:1px solid var(--line)" />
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

  // Diferencia real entre el BCV y el paralelo (promedio).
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
          <button data-apply-src="binance" aria-selected="${state.settings.rateSource === 'binance'}">Promedio</button>
        </div>
      </div>

      <div class="field">
        <label class="field-label" for="r-bcv">BCV (Bs por USD)</label>
        <input class="input num" id="r-bcv" data-bcv inputmode="decimal" placeholder="0,00" value="${esc(fmtRateInput(st.bcv))}" />
      </div>
      <div class="field">
        <label class="field-label" for="r-bin">Paralelo · promedio (Bs por USD)</label>
        <input class="input num" id="r-bin" data-bin inputmode="decimal" placeholder="0,00" value="${esc(fmtRateInput(st.binance))}" />
      </div>

      ${gapPct ? `<div class="dim" style="font-size:12px;margin-top:8px">
        El paralelo está <b style="color:${gapPct > 0 ? 'var(--warn)' : 'var(--income)'}">${gapPct > 0 ? '+' : ''}${gapPct.toFixed(1)}%</b>
        ${gapPct > 0 ? 'por encima' : 'por debajo'} del BCV${st.spreadPct > 0 ? ` · spread ${st.spreadPct.toFixed(2)}%` : ''}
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
        toast(`Tasa guardada · se aplica ${applySrc === 'bcv' ? 'BCV' : 'Promedio'}`);
        api.close();
      });
    }
  });
}

/* ---------- Deudas ---------- */

/**
 * Anotar o editar una deuda. No es un gasto: no toca los totales todavía.
 */
export async function openDebtSheet({ debt = null, dir = null } = {}) {
  const editing = !!debt;
  const tz = state.settings.tz;
  const today = todayKey(tz);

  // El lado manda las palabras: no es lo mismo deber que prestar.
  const side = debt?.dir || dir || state.settings.debtsView || 'owe';
  const meDeben = side === 'owed';

  const draft = {
    what: debt?.what || '',
    raw: debt ? centsToPlain(debt.amountCents) : '',
    currency: debt?.currency || state.settings.defaultCurrency || 'VES',
    categoryId: debt?.categoryId || 'c-other',
    dueDate: debt?.dueDate || null,
    note: debt?.note || '',
    shot: null,
    removeShot: false
  };

  const body = `
    <div class="field" style="margin-bottom:4px">
      <label class="field-label" for="d-what">${meDeben ? '¿Qué te deben?' : '¿Qué debes?'}</label>
      <input class="input" id="d-what" data-what maxlength="120" enterkeyhint="next"
             placeholder="${meDeben ? 'Ej. Le presté a…' : 'Ej. Alquiler de diciembre · Pedro'}"
             value="${esc(draft.what)}" />
    </div>

    <div class="field">
      <label class="field-label" for="d-amount">Monto</label>
      <div class="row" style="gap:8px;align-items:center">
        <input class="input num grow" id="d-amount" data-amount inputmode="decimal" placeholder="0,00"
               value="${esc(draft.raw)}" style="font-size:21px;font-weight:700" />
        <div class="seg accent" data-cur-switch role="group" aria-label="Moneda de la deuda" style="max-width:132px;flex:none">
          <button data-cur="VES" aria-selected="${draft.currency === 'VES'}">Bs</button>
          <button data-cur="USD" aria-selected="${draft.currency === 'USD'}">$</button>
        </div>
      </div>
      <div class="dim num" data-conv style="font-size:12.5px;margin-top:7px;min-height:16px"></div>
    </div>

    <div class="field">
      <span class="field-label">Categoría</span>
      <div class="chips" data-chips></div>
    </div>

    <div class="field">
      <span class="field-label">${meDeben ? '¿Cuándo te la pagan? (opcional)' : '¿Cuándo la pagas? (opcional)'}</span>
      <div class="chips">
        <button class="chip" data-due="none" aria-pressed="${!draft.dueDate}">Sin fecha</button>
        <button class="chip" data-due="pick" aria-pressed="${!!draft.dueDate}">
          ${icon('calendar')} <span data-due-label>${draft.dueDate ? esc(fmtLong(draft.dueDate)) : 'Elegir fecha'}</span>
        </button>
      </div>
      <input type="date" data-date value="${draft.dueDate || ''}" tabindex="-1" aria-hidden="true"
             style="position:absolute;width:1px;height:1px;opacity:0;border:0;padding:0" />
    </div>

    <div class="field" style="padding-bottom:12px">
      <label class="field-label" for="d-note">Nota (opcional)</label>
      <input class="input" id="d-note" data-note maxlength="240" enterkeyhint="done"
             placeholder="${meDeben ? 'Ej. le presté para la medicina' : 'Ej. me prestó para la medicina'}"
             value="${esc(draft.note)}" />
    </div>

    <div class="field" style="padding-bottom:12px">
      <span class="field-label">Captura (opcional)</span>
      <button class="capture-slot" type="button" data-cap-toggle style="margin-top:0">
        <span class="ph">${icon('camera')}</span>
        <span class="grow" data-cap-label>Adjuntar captura</span>
        ${icon('chevron', 'chev')}
      </button>
      <div data-cap-preview style="margin-top:9px"></div>
      <input type="file" accept="image/*" capture="environment" data-file hidden />
      <p class="dim" style="font-size:11px;line-height:1.45;margin-top:6px">
        Por ejemplo la captura de la transferencia o el mensaje de lo que te prestaron.
      </p>
    </div>
  `;

  openSheet({
    title: editing ? (meDeben ? 'Editar' : 'Editar deuda') : (meDeben ? 'Anotar que me deben' : 'Nueva deuda'),
    body,
    foot: `<button class="btn btn-primary btn-block" data-save>${editing ? 'Guardar cambios' : (meDeben ? 'Anotar' : 'Anotar deuda')}</button>`,
    onMount(root, api) {
      const amtEl = root.querySelector('[data-amount]');
      const exprEl = root.querySelector('[data-expr]');
      const convEl = root.querySelector('[data-conv]');
      const chipsEl = root.querySelector('[data-chips]');
      const curSwitch = root.querySelector('[data-cur-switch]');
      const dueLabel = root.querySelector('[data-due-label]');
      const dueButtons = root.querySelectorAll('[data-due]');
      const dateInput = root.querySelector('[data-date]');
      const saveBtn = root.querySelector('[data-save]');

      // Captura del comprobante: la transferencia o el mensaje del préstamo.
      const previewEl = root.querySelector('[data-cap-preview]');
      const fileInput = root.querySelector('[data-file]');
      const capLabel = root.querySelector('[data-cap-label]');
      let previewUrl = null;

      async function applyDebtShot(source) {
        if (!source) return;
        toast('Optimizando captura…', 'ok', 1200);
        try {
          const blob = await compressImage(source);
          draft.shot = blob;
          draft.removeShot = false;
          if (previewUrl) URL.revokeObjectURL(previewUrl);
          previewUrl = URL.createObjectURL(blob);
          previewEl.innerHTML = `
            <div class="capture-preview">
              <img src="${previewUrl}" alt="Captura adjunta" />
              <span class="grow">Captura lista · ${(blob.size / 1024).toFixed(0)} KB</span>
              <button class="icon-btn sm ghost" data-remove-shot aria-label="Quitar">${icon('close')}</button>
            </div>`;
          if (capLabel) capLabel.textContent = 'Cambiar captura';
        } catch (err) {
          toast('No se pudo adjuntar la captura', 'warn');
        }
      }

      fileInput.addEventListener('change', async (e) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (file) await applyDebtShot(file);
      });

      function renderChips() {
        chipsEl.innerHTML = catsOf('expense').map((c) => `
          <button class="chip" data-cat="${esc(c.id)}" aria-pressed="${c.id === draft.categoryId}">
            <span>${glyph(c.icon)}</span>${esc(c.name)}
          </button>`).join('');
      }

      function syncCurrency() {
        curSwitch.querySelectorAll('[data-cur]').forEach((b) => {
          b.setAttribute('aria-selected', String(b.dataset.cur === draft.currency));
        });
      }

      let convToken = 0;
      async function renderConv() {
        const cents = parseAmountToCents(amtEl.value);
        syncCurrency();
        saveBtn.disabled = !(cents > 0);

        const token = ++convToken;
        if (!(cents > 0)) { convEl.textContent = ''; return; }

        const info = await resolveRate(today, state.settings.rateSource);
        if (token !== convToken) return;

        if (!(info.rate > 0)) {
          convEl.textContent = 'Falta la tasa del día · podés anotarla igual';
          return;
        }
        convEl.innerHTML = draft.currency === 'USD'
          ? `≈ <b>${fmtVes(convert(cents, 'USD', 'VES', info.rate))}</b> a la tasa de hoy`
          : `≈ <b>${fmtUsd(convert(cents, 'VES', 'USD', info.rate))}</b> a la tasa de hoy`;
      }

      function syncDue() {
        dueButtons.forEach((b) => b.setAttribute('aria-pressed', String(
          b.dataset.due === 'none' ? !draft.dueDate : !!draft.dueDate
        )));
        dueLabel.textContent = draft.dueDate ? fmtLong(draft.dueDate) : 'Elegir fecha';
        dateInput.value = draft.dueDate || '';
      }

      root.addEventListener('click', async (e) => {
        if (e.target.closest('[data-cap-toggle]')) {
          const shot = await takePhoto(fileInput);
          if (shot) await applyDebtShot(shot);
          return;
        }

        if (e.target.closest('[data-remove-shot]')) {
          draft.shot = null;
          draft.removeShot = true;
          if (previewUrl) { URL.revokeObjectURL(previewUrl); previewUrl = null; }
          previewEl.innerHTML = '';
          if (capLabel) capLabel.textContent = 'Adjuntar captura';
          return;
        }

        const cur = e.target.closest('[data-cur]');
        if (cur) {
          if (cur.dataset.cur === draft.currency) return;
          draft.currency = cur.dataset.cur;
          haptic(8);
          renderConv();
          return;
        }

        const cbtn = e.target.closest('[data-cat]');
        if (cbtn) {
          draft.categoryId = cbtn.dataset.cat;
          chipsEl.querySelectorAll('[data-cat]').forEach((b) => b.setAttribute('aria-pressed', String(b === cbtn)));
          haptic(6);
          return;
        }

        const due = e.target.closest('[data-due]');
        if (due) {
          if (due.dataset.due === 'none') {
            draft.dueDate = null;
            syncDue();
            return;
          }
          openDatePicker();
          return;
        }

        if (e.target.closest('[data-save]')) await save();
      });

      function openDatePicker() {
        try {
          if (typeof dateInput.showPicker === 'function') { dateInput.showPicker(); return; }
        } catch (_) { /* algunos navegadores lo bloquean */ }
        dateInput.focus();
        dateInput.click();
      }

      dateInput.addEventListener('change', () => {
        draft.dueDate = dateInput.value || null;
        syncDue();
      });

      amtEl.addEventListener('input', renderConv);

      async function save() {
        const cents = parseAmountToCents(amtEl.value);
        if (!(cents > 0)) { toast('Escribe el monto', 'warn'); return; }
        const what = root.querySelector('[data-what]').value.trim();
        if (!what) { toast(meDeben ? 'Escribe qué te deben' : 'Escribe qué debes', 'warn'); return; }

        const info = await resolveRate(today, state.settings.rateSource);
        const payload = {
          what,
          amountCents: cents,
          currency: draft.currency,
          categoryId: draft.categoryId,
          dir: side,
          dueDate: draft.dueDate,
          note: root.querySelector('[data-note]').value,
          rateRef: info.rate,
          rateRefSource: state.settings.rateSource
        };

        saveBtn.disabled = true;
        try {
          let idDeuda = debt?.id || null;

          if (editing) {
            await updateDebt(debt.id, payload);
            toast('Deuda actualizada');
          } else {
            const creada = await addDebt(payload);
            idDeuda = creada.id;
            haptic(16);
            toast(meDeben ? 'Anotado · todavía no es un ingreso' : 'Deuda anotada · todavía no es un gasto');
          }

          // La captura se guarda aparte, igual que la de un movimiento.
          if (idDeuda && draft.shot) {
            try { await db.putShot(idDeuda, draft.shot); } catch (err) { console.warn('[debt shot]', err); }
          } else if (idDeuda && draft.removeShot) {
            try { await db.delShot(idDeuda); } catch (err) { console.warn('[debt shot]', err); }
          }

          api.close();
        } catch (err) {
          saveBtn.disabled = false;
          toast(err.message || 'No se pudo guardar', 'warn');
        }
      }

      renderChips();
      syncDue();
      renderConv();
    }
  });
}

/** Detalle de una deuda: saldo, abonos hechos y la acción de abonar. */
export async function openDebtDetail(input) {
  const debt = normalizeDebt(input);
  const c = cat(debt.categoryId);
  const rate = (R.effectiveRate(R.state, state.settings.rateSource) || debt.rateRef || 0);
  const today = todayKey(state.settings.tz);

  const abonado = debtPaidCents(debt);
  const saldo = debtRemainingCents(debt);
  const settled = saldo === 0 && abonado > 0;
  const overdue = !settled && debt.dueDate && debt.dueDate < today;
  const meDeben = debt.dir === 'owed';
  const quien = meDeben ? 'cobro' : 'abono';

  const converted = debt.currency === 'USD'
    ? fmtVes(convert(saldo, 'USD', 'VES', rate))
    : fmtUsd(convert(saldo, 'VES', 'USD', rate));

  const payments = [...debt.payments]
    .sort((a, b) => String(b.day).localeCompare(String(a.day)) || (b.createdAt || 0) - (a.createdAt || 0));

  const shotDeuda = await db.getShot(debt.id).catch(() => null);
  let shotUrl = null;
  if (shotDeuda?.blob) shotUrl = URL.createObjectURL(shotDeuda.blob);

  const statusPill = settled
    ? `<span class="pill ok">${meDeben ? 'Cobrada' : 'Pagada'}</span>`
    : overdue
      ? `<span class="pill warn">${meDeben ? 'Atrasada' : 'Vencida'}</span>`
      : abonado > 0
        ? `<span class="pill">${meDeben ? 'Cobrada en parte' : 'Abonada en parte'}</span>`
        : '<span class="pill">Sin pagar</span>';

  openSheet({
    title: meDeben ? 'Me deben' : 'Deuda',
    body: `
      <div style="text-align:center;padding:6px 0 14px">
        <div class="tx-ico lg" style="width:56px;height:56px;margin:0 auto 10px;background:${c.color}1a;border-color:${c.color}33">${glyph(c.icon)}</div>
        <div class="num" style="font-size:30px;font-weight:720;letter-spacing:-.04em;color:${settled ? 'var(--text-2)' : 'var(--text)'}">
          ${esc(fmtMoney(saldo > 0 ? saldo : debt.amountCents, debt.currency))}
        </div>
        <div class="dim" style="margin-top:3px;font-size:12px">
          ${saldo > 0
            ? `saldo pendiente${abonado > 0 ? ` · de ${esc(fmtMoney(debt.amountCents, debt.currency))}` : ''}`
            : (meDeben ? 'cobrada' : 'deuda saldada')}
        </div>
        <div class="dim num" style="margin-top:4px">${rate > 0 ? `≈ ${esc(converted)}` : 'sin tasa'}</div>
        <div style="margin-top:8px">${statusPill}</div>
      </div>

      <div class="settings-group">
        <div class="set-row"><span class="ic">${icon('note')}</span><span class="grow"><span class="t" style="white-space:normal">${esc(debt.what)}</span><span class="s">${meDeben ? 'Me deben' : 'Deuda'}</span></span></div>
        <div class="set-row"><span class="ic">${glyph(c.icon)}</span><span class="grow"><span class="t">${esc(c.name)}</span><span class="s">${meDeben ? 'Categoría del ingreso al cobrar' : 'Categoría del gasto al abonar'}</span></span></div>
        ${debt.dueDate ? `<div class="set-row"><span class="ic">${icon('calendar')}</span><span class="grow"><span class="t">${esc(fmtLong(debt.dueDate))}</span><span class="s">${esc(dueLabel(debt.dueDate, state.settings.tz))}</span></span></div>` : ''}
        ${debt.note ? `<div class="set-row"><span class="ic">${icon('file')}</span><span class="grow"><span class="t" style="white-space:normal">${esc(debt.note)}</span><span class="s">Nota</span></span></div>` : ''}
        ${abonado > 0 ? `<div class="set-row"><span class="ic">${icon('check')}</span><span class="grow"><span class="t">Abonado ${esc(fmtMoney(abonado, debt.currency))}</span><span class="s">${settled ? (meDeben ? 'Ya cuenta como ingreso' : 'Ya cuenta como gasto') : `Falta ${esc(fmtMoney(saldo, debt.currency))}`}</span></span></div>` : ''}
      </div>

      ${payments.length ? `
        <section class="sec" style="margin-top:16px">
          <div class="sec-head"><span class="sec-title">${meDeben ? 'Cobros' : 'Abonos'}</span><span class="dim" style="font-size:11.5px">${payments.length}</span></div>
          <div class="settings-group">
            ${payments.map((p) => `
              <div class="set-row">
                <span class="ic">${icon('check')}</span>
                <span class="grow">
                  <span class="t num">${esc(fmtMoney(p.amountCents, debt.currency))}</span>
                  <span class="s">${esc(fmtLong(p.day))}${p.rate > 0 ? ` · tasa ${fmtRate(p.rate)}` : ''}</span>
                </span>
                <button class="icon-btn sm ghost" data-del-payment="${esc(p.id)}" aria-label="Borrar ${quien}">${icon('trash')}</button>
              </div>`).join('')}
          </div>
        </section>` : ''}

      ${saldo > 0 ? `<p class="dim" style="font-size:11.5px;line-height:1.5;margin-top:14px">
        Cada ${quien} registra ${meDeben ? 'un ingreso' : 'un gasto'} con la tasa de ese día. La deuda sigue
        pendiente hasta que el saldo llegue a cero.
      </p>` : ''}

      ${payments.length === 0 ? `<button class="link" data-del style="margin:16px auto 0;display:flex;justify-content:center;color:var(--expense)">Borrar ${meDeben ? 'lo que me deben' : 'deuda'}</button>` : ''}
      <div style="height:12px"></div>
    `,
    foot: saldo > 0
      ? `<div class="row" style="gap:8px">
           <button class="btn grow" data-edit>${icon('edit')} Editar</button>
           <button class="btn grow btn-primary" data-pay>${icon('plus')} ${meDeben ? 'Cobrar' : 'Abonar'}</button>
         </div>`
      : `<div class="row" style="gap:8px">
           <button class="btn grow" data-unpay>Volver a pendiente</button>
         </div>`,
    onMount(root, api) {
      root.querySelector('[data-pay]')?.addEventListener('click', () => {
        api.close();
        setTimeout(() => openPayDebtSheet(debt), 180);
      });

      root.querySelector('[data-edit]')?.addEventListener('click', () => {
        api.close();
        setTimeout(() => openDebtSheet({ debt }), 180);
      });

      root.querySelectorAll('[data-del-payment]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const ok = await confirmSheet({
            title: `¿Borrar este ${quien}?`,
            message: `Se borra el ${meDeben ? 'ingreso' : 'gasto'} que generó y el saldo de la deuda vuelve a subir.`,
            confirm: `Borrar ${quien}`
          });
          if (!ok) return;
          await removeDebtPayment(debt.id, btn.dataset.delPayment);
          toast(`${meDeben ? 'Cobro' : 'Abono'} borrado`);
          api.close();
          const fresh = await getDebt(debt.id);
          if (fresh) setTimeout(() => openDebtDetail(fresh), 200);
        });
      });

      root.querySelector('[data-unpay]')?.addEventListener('click', async () => {
        const ok = await confirmSheet({
          title: '¿Volver a pendiente?',
          message: 'Se borran todos los abonos de esta deuda y los gastos que generaron. Vuelve a quedar como nueva.',
          confirm: 'Volver a pendiente'
        });
        if (!ok) return;
        await unpayDebt(debt.id);
        toast('La deuda volvió a pendiente');
        api.close();
      });

      root.querySelector('[data-del]')?.addEventListener('click', async () => {
        const ok = await confirmSheet({
          title: '¿Borrar deuda?',
          message: `Se elimina "${debt.what}" de tus deudas. No afecta tus gastos, porque todavía no era uno.`,
          confirm: 'Borrar'
        });
        if (!ok) return;
        await deleteDebt(debt.id);
        toast('Deuda borrada');
        api.close();
      });
    }
  });
}

/** Abonar: registra un gasto por la parte que se paga, con la tasa del día. */
export async function openPayDebtSheet(input) {
  const debt = normalizeDebt(input);
  const tz = state.settings.tz;
  const today = todayKey(tz);

  const abonado = debtPaidCents(debt);
  const saldo = debtRemainingCents(debt);

  // Cobrar (me deben) es plata que entra; pagar (debo) es plata que sale.
  const esCobro = debt.dir === 'owed';
  const accounts = state.accounts || [];
  const selectedAcc = debt.accountId || state.settings.lastAccountId || accounts[0]?.id || 'a-cash';

  const draft = {
    day: today,
    rateSource: state.settings.rateSource === 'bcv' ? 'bcv' : 'binance',
    raw: centsToPlain(saldo),
    accountId: selectedAcc
  };

  let rateInfo = await resolveRate(draft.day, draft.rateSource);

  const body = `
    <div style="text-align:center;padding:2px 0 14px">
      <div class="dim" style="font-size:12.5px">${esc(debt.what)}</div>
      <div class="num" style="font-size:29px;font-weight:720;letter-spacing:-.04em;margin-top:4px">
        ${esc(fmtMoney(saldo, debt.currency))}
      </div>
      <div class="dim" style="font-size:12px;margin-top:3px">
        ${abonado > 0
          ? `saldo pendiente · ya abonaste ${esc(fmtMoney(abonado, debt.currency))} de ${esc(fmtMoney(debt.amountCents, debt.currency))}`
          : 'saldo pendiente'}
      </div>
    </div>

    <div class="field">
      <label class="field-label" for="p-amount">${esCobro ? '¿Cuánto te pagó?' : '¿Cuánto abonás?'}</label>
      <div class="row" style="gap:8px">
        <input class="input num grow" id="p-amount" data-amount inputmode="decimal"
               value="${esc(draft.raw)}" style="font-size:20px;font-weight:700" />
        <button class="btn btn-sm" data-all style="flex:none">Todo</button>
      </div>
      <div class="dim num" data-conv style="font-size:12.5px;margin-top:7px;min-height:16px"></div>
    </div>

    <div class="field">
      <span class="field-label">${esCobro ? '¿En qué cuenta te la pagaron?' : '¿De qué cuenta salió?'}</span>
      <div class="chips" data-acc style="flex-wrap:wrap">
        ${accounts.map((a) => `
          <button class="chip" data-acc-id="${esc(a.id)}" aria-pressed="${a.id === draft.accountId}">
            ${glyph(a.icon || 'wallet')} ${esc(a.name)}
          </button>`).join('')}
      </div>
    </div>

    <div class="field">
      <span class="field-label">${esCobro ? '¿Cuándo te la pagaron?' : '¿Cuándo la pagaste?'}</span>
      <div class="chips">
        <button class="chip" data-day="${today}" aria-pressed="true">Hoy</button>
        <button class="chip" data-day="${addDays(today, -1)}" aria-pressed="false">Ayer</button>
        <button class="chip" data-open-date aria-label="Elegir otra fecha">
          ${icon('calendar')} <span data-date-label>Otra fecha</span>
        </button>
      </div>
      <input type="date" data-date value="${today}" max="${today}" tabindex="-1" aria-hidden="true"
             style="position:absolute;width:1px;height:1px;opacity:0;border:0;padding:0" />
    </div>

    <div class="field" style="padding-bottom:8px">
      <span class="field-label">Tasa que se usará</span>
      <div class="seg" data-rateseg style="max-width:260px">
        <button data-rate="bcv" aria-selected="${draft.rateSource === 'bcv'}">BCV</button>
        <button data-rate="binance" aria-selected="${draft.rateSource === 'binance'}">Promedio</button>
      </div>
    </div>

    <p class="dim" style="font-size:11.5px;line-height:1.5;padding:6px 2px 0">
      Cada ${esCobro ? 'cobro registra un ingreso' : 'abono registra un gasto'} con la tasa de ese día.
      ${esCobro ? 'La deuda sigue pendiente' : 'La deuda sigue pendiente'} hasta que el saldo llegue a cero.
    </p>
    <div style="height:8px"></div>
  `;

  openSheet({
    title: esCobro ? 'Cobrar lo que me deben' : 'Abonar a la deuda',
    body,
    foot: `
      <div class="row" style="gap:8px">
        <button class="btn grow" data-cancel>Cancelar</button>
        <button class="btn grow btn-primary" data-confirm>${esCobro ? 'Cobrar' : 'Abonar'}</button>
      </div>`,
    onMount(root, api) {
      const amtEl = root.querySelector('[data-amount]');
      const exprEl = root.querySelector('[data-expr]');
      const convEl = root.querySelector('[data-conv]');
      const rateSeg = root.querySelector('[data-rateseg]');
      const dateLabel = root.querySelector('[data-date-label]');
      const dateInput = root.querySelector('[data-date]');
      const confirmBtn = root.querySelector('[data-confirm]');

      /** Lo que se va a abonar, sin pasarse del saldo. */
      function amountNow() {
        return Math.min(saldo, Math.max(0, parseAmountToCents(amtEl.value)));
      }

      function renderConv() {
        // Nunca más que el saldo: si se pasa, se corrige el campo.
        if (parseAmountToCents(amtEl.value) > saldo) amtEl.value = centsToPlain(saldo);

        const amount = amountNow();
        const r = rateInfo.rate;
        const label = draft.rateSource === 'bcv' ? 'BCV' : 'Promedio';

        confirmBtn.textContent = esCobro
          ? (amount >= saldo ? 'Cobrar todo' : 'Cobrar')
          : (amount >= saldo ? 'Pagar todo' : 'Abonar');

        if (!(r > 0)) {
          convEl.innerHTML = `Falta la tasa del día · <button class="link" style="font-size:12.5px" data-fix-rate>fijarla</button>`;
          confirmBtn.disabled = true;
          return;
        }
        if (!(amount > 0)) {
          convEl.textContent = '';
          confirmBtn.disabled = true;
          return;
        }

        const other = debt.currency === 'USD'
          ? fmtVes(convert(amount, 'USD', 'VES', r))
          : fmtUsd(convert(amount, 'VES', 'USD', r));
        const restante = saldo - amount;

        convEl.innerHTML = `≈ <b>${esc(other)}</b> · tasa ${label} ${fmtRate(r)}` +
          (restante > 0
            ? ` · quedarían ${esc(fmtMoney(restante, debt.currency))}`
            : ' · salda la deuda');
        confirmBtn.disabled = false;
      }

      root.addEventListener('click', async (e) => {
        const accBtn = e.target.closest('[data-acc-id]');
        if (accBtn) {
          draft.accountId = accBtn.dataset.accId;
          root.querySelectorAll('[data-acc-id]').forEach((b) => b.setAttribute('aria-pressed', String(b === accBtn)));
          haptic(6);
          return;
        }

        const dayBtn = e.target.closest('[data-day]');
        if (dayBtn) {
          draft.day = dayBtn.dataset.day;
          root.querySelectorAll('[data-day]').forEach((b) => b.setAttribute('aria-pressed', String(b === dayBtn)));
          dateLabel.textContent = 'Otra fecha';
          dateInput.value = draft.day;
          rateInfo = await resolveRate(draft.day, draft.rateSource);
          renderConv();
          return;
        }

        if (e.target.closest('[data-open-date]')) {
          try {
            if (typeof dateInput.showPicker === 'function') dateInput.showPicker();
            else { dateInput.focus(); dateInput.click(); }
          } catch (_) { dateInput.focus(); dateInput.click(); }
          return;
        }

        const rateBtn = e.target.closest('[data-rate]');
        if (rateBtn) {
          draft.rateSource = rateBtn.dataset.rate;
          rateSeg.querySelectorAll('[data-rate]').forEach((b) => b.setAttribute('aria-selected', String(b === rateBtn)));
          rateInfo = await resolveRate(draft.day, draft.rateSource);
          renderConv();
          return;
        }

        if (e.target.closest('[data-fix-rate]')) {
          api.close();
          setTimeout(openRateSheet, 180);
          return;
        }

        if (e.target.closest('[data-cancel]')) { api.close(); return; }

        if (e.target.closest('[data-all]')) {
          amtEl.value = centsToPlain(saldo);
          renderConv();
          return;
        }

        if (e.target.closest('[data-confirm]')) {
          if (!(rateInfo.rate > 0)) { toast('Falta la tasa del día', 'warn'); return; }
          const amount = amountNow();
          if (!(amount > 0)) { toast('Escribe cuánto abonás', 'warn'); return; }

          confirmBtn.disabled = true;
          try {
            const { tx, remaining } = await payDebt(debt.id, {
              amountCents: amount,
              day: draft.day,
              rate: rateInfo.rate,
              rateSource: draft.rateSource,
              accountId: draft.accountId
            });
            haptic(20);
            toast(remaining === 0
              ? `${esCobro ? 'Cobrada' : 'Deuda saldada'} · se registró ${fmtVes(tx.amountVes)}`
              : `${esCobro ? 'Cobro' : 'Abono'} de ${fmtVes(tx.amountVes)} registrado · falta ${fmtMoney(remaining, debt.currency)}`);
            api.close();
          } catch (err) {
            confirmBtn.disabled = false;
            toast(err.message || 'No se pudo abonar', 'warn');
          }
        }
      });

      amtEl.addEventListener('input', renderConv);

      dateInput.addEventListener('change', async () => {
        if (!dateInput.value) return;
        draft.day = dateInput.value;
        dateLabel.textContent = fmtLong(draft.day);
        root.querySelectorAll('[data-day]').forEach((b) => b.setAttribute('aria-pressed', 'false'));
        rateInfo = await resolveRate(draft.day, draft.rateSource);
        renderConv();
      });

      renderConv();
    }
  });
}

/* ---------- Servicios: pantallas que vendo ---------- */

/** Crear un servicio del catálogo (Netflix, Disney+...). */
export async function openServiceSheet({ service = null } = {}) {
  const editing = !!service;

  const body = `
    <div class="field">
      <label class="field-label" for="sv-name">Nombre</label>
      <input class="input" id="sv-name" data-name maxlength="40" placeholder="Ej. Netflix"
             value="${esc(service?.name || '')}" />
    </div>
    <div class="field">
      <span class="field-label">Precio de un perfil (1 mes)</span>
      <div class="row" style="gap:8px;align-items:center">
        <input class="input num grow" data-profile-price inputmode="decimal"
               value="${esc(centsToPlain(service?.profilePrice ?? 500))}" style="font-weight:700" />
        <span class="dim">USD</span>
      </div>
    </div>
    <div class="field">
      <span class="field-label">Precio de un miembro extra (1 mes)</span>
      <div class="row" style="gap:8px;align-items:center">
        <input class="input num grow" data-extra-price inputmode="decimal"
               value="${esc(centsToPlain(service?.extraPrice ?? 600))}" style="font-weight:700" />
        <span class="dim">USD</span>
      </div>
      <p class="dim" style="font-size:11.5px;margin-top:7px;line-height:1.5">
        Los miembros extra son los que la cuenta da aparte de los perfiles. Casi siempre se cobran más.
      </p>
    </div>
  `;

  openSheet({
    title: editing ? 'Editar servicio' : 'Nuevo servicio',
    body,
    foot: `<button class="btn btn-primary btn-block" data-save>${editing ? 'Guardar' : 'Crear'}</button>`,
    onMount(root, api) {
      root.querySelector('[data-save]').addEventListener('click', async () => {
        const name = root.querySelector('[data-name]').value.trim();
        if (!name) { toast('Ponele un nombre', 'warn'); return; }

        const perfil = parseAmountToCents(root.querySelector('[data-profile-price]').value);
        const extra = parseAmountToCents(root.querySelector('[data-extra-price]').value);

        try {
          if (editing) await updateService(service.id, { name, profilePrice: perfil, extraPrice: extra });
          else await addService({ name, profilePrice: perfil, extraPrice: extra, currency: 'USD' });
          haptic(14);
          toast(editing ? 'Servicio actualizado' : `${name} agregado`);
          api.close();
          refresh();
        } catch (err) {
          toast(err.message || 'No se pudo guardar', 'warn');
        }
      });
    }
  });
}

/** Cargar una cuenta real de un servicio, con sus perfiles y extras. */
export async function openSubSheet({ serviceId, sub = null } = {}) {
  const services = await listServices();
  const service = services.find((s) => s.id === (sub?.serviceId || serviceId)) || services[0];
  if (!service) { toast('Primero creá un servicio', 'warn'); return; }

  const editing = !!sub;

  const body = `
    <div style="display:flex;align-items:center;gap:10px;padding:2px 2px 14px">
      <span class="tx-ico" style="background:${service.color}22;border-color:${service.color}44;color:${service.color};font-weight:800">
        ${esc(service.name.slice(0, 1).toUpperCase())}
      </span>
      <div class="grow">
        <div style="font-size:14px;font-weight:620">${esc(service.name)}</div>
        <div class="dim" style="font-size:11.5px">Perfil ${esc(fmtMoney(service.profilePrice, 'USD'))} · extra ${esc(fmtMoney(service.extraPrice, 'USD'))}</div>
      </div>
    </div>

    <div class="field">
      <label class="field-label" for="sb-email">Correo de la cuenta</label>
      <input class="input" id="sb-email" data-email inputmode="email" autocomplete="off" spellcheck="false"
             placeholder="neomar@ejemplo.com" value="${esc(sub?.email || '')}" />
    </div>

    <div class="row" style="gap:10px">
      <div class="field grow">
        <label class="field-label" for="sb-profiles">Perfiles</label>
        <input class="input num" id="sb-profiles" data-profiles inputmode="numeric"
               value="${sub?.profiles ?? 4}" />
      </div>
      <div class="field grow">
        <label class="field-label" for="sb-extras">Miembros extra</label>
        <input class="input num" id="sb-extras" data-extras inputmode="numeric"
               value="${sub?.extras ?? 0}" />
      </div>
    </div>

    <p class="dim" style="font-size:11.5px;line-height:1.5;padding:2px">
      Netflix, Disney+ y Crunchyroll dan 4 perfiles. Los miembros extra se crean aparte
      y se cobran distinto.
    </p>
    ${editing ? `<button class="link" data-del-sub style="margin:14px auto 0;display:flex;justify-content:center;color:var(--expense)">Borrar esta cuenta</button>` : ''}
    <div style="height:8px"></div>
  `;

  openSheet({
    title: editing ? 'Editar cuenta' : 'Nueva cuenta',
    body,
    foot: `<button class="btn btn-primary btn-block" data-save>${editing ? 'Guardar' : 'Crear puestos'}</button>`,
    onMount(root, api) {
      root.addEventListener('click', async (e) => {
        if (e.target.closest('[data-del-sub]')) {
          const ok = await confirmSheet({
            title: '¿Borrar esta cuenta?',
            message: 'Se van sus puestos. Lo que estaba vendido se libera, pero las ventas quedan en el historial.',
            confirm: 'Borrar cuenta'
          });
          if (!ok) return;
          await deleteSub(sub.id);
          toast('Cuenta borrada');
          api.close();
          refresh();
          return;
        }

        if (!e.target.closest('[data-save]')) return;

        const email = root.querySelector('[data-email]').value.trim();
        const profiles = Math.max(0, Math.min(10, Math.round(Number(root.querySelector('[data-profiles]').value) || 0)));
        const extras = Math.max(0, Math.min(10, Math.round(Number(root.querySelector('[data-extras]').value) || 0)));

        if (!profiles && !extras) { toast('Poné al menos un perfil', 'warn'); return; }

        try {
          if (editing) {
            await updateSub(sub.id, { email, profiles, extras });
            haptic(14);
            toast('Cuenta actualizada');
          } else {
            await addSub({ serviceId: service.id, email, profiles, extras });
            haptic(16);
            toast(`${service.name} · ${profiles + extras} puestos`);
          }
          api.close();
          refresh();
        } catch (err) {
          toast(err.message || 'No se pudo guardar', 'warn');
        }
      });
    }
  });
}

/**
 * El puesto: si está libre, se vende; si está ocupado, se cobra, renueva o
 * suspende (que lo deja libre para otro cliente).
 */
export async function openSlotSheet({ slotId } = {}) {
  const slots = await listSlots();
  const slot = slots.find((s) => s.id === slotId);
  if (!slot) { toast('Ese puesto ya no existe', 'warn'); return; }

  const [services, subs, sales] = await Promise.all([listServices(), listSubs(), listSales()]);
  const sub = subs.find((s) => s.id === slot.subId);
  const service = services.find((s) => s.id === sub?.serviceId);
  const sale = activeSaleOf(sales, slot.id);
  const today = todayKey(state.settings.tz);
  const rate = (R.effectiveRate(R.state, state.settings.rateSource) || 0);

  const nombre = slotName(slot);
  const precioSugerido = slot.type === 'extra' ? service?.extraPrice : service?.profilePrice;

  /* ---- Puesto libre: vender ---- */
  if (!sale) {
    const body = `
      <div style="text-align:center;padding:2px 0 14px">
        <div class="dim" style="font-size:12.5px">${esc(service?.name || 'Servicio')} · ${esc(sub?.email || '')}</div>
        <div class="num" style="font-size:24px;font-weight:720;margin-top:4px">${esc(nombre)}</div>
        <span class="pill" style="margin-top:8px">Libre</span>
      </div>

      <div class="field">
        <label class="field-label" for="sl-client">¿A quién se lo vendés?</label>
        <input class="input" id="sl-client" data-client maxlength="60" placeholder="Nombre del cliente" />
      </div>

      <div class="field">
        <label class="field-label" for="sl-phone">Teléfono (opcional)</label>
        <input class="input" id="sl-phone" data-phone inputmode="tel" autocomplete="off" maxlength="20"
               placeholder="0414-1234567" />
      </div>

      <div class="field">
        <span class="field-label">¿Cuántos meses?</span>
        <div class="chips">
          <button class="chip" data-months="1" aria-pressed="true">1 mes</button>
          <button class="chip" data-months="3" aria-pressed="false">3 meses</button>
          <button class="chip" data-months="6" aria-pressed="false">6 meses</button>
          <button class="chip" data-months="12" aria-pressed="false">12 meses</button>
        </div>
      </div>

      <div class="field">
        <span class="field-label">¿Desde cuándo la tiene?</span>
        <div class="chips">
          <button class="chip" data-start="today" aria-pressed="true">Hoy</button>
          <button class="chip" data-start="pick" aria-pressed="false">
            ${icon('calendar')} <span data-start-label>Otra fecha</span>
          </button>
        </div>
        <input type="date" data-start-date value="${today}" tabindex="-1" aria-hidden="true"
               style="position:absolute;width:1px;height:1px;opacity:0;border:0;padding:0" />
        <p class="dim" style="font-size:11.5px;margin-top:8px;line-height:1.45">
          Si ya la venía usando, poné la fecha en que empezó y el vencimiento se acomoda solo.
        </p>
      </div>

      <div class="field">
        <span class="field-label">Precio por mes</span>
        <div class="row" style="gap:8px;align-items:center">
          <input class="input num grow" data-price inputmode="decimal"
                 value="${esc(centsToPlain(precioSugerido || 500))}" style="font-weight:700" />
          <span class="dim">USD</span>
        </div>
      </div>

      <div class="settings-group" style="margin-bottom:10px">
        <div class="set-row">
          <span class="ic">${icon('calendar')}</span>
          <span class="grow">
            <span class="t" data-due-line>Vence el …</span>
            <span class="s" data-due-note>Se calcula solo</span>
          </span>
        </div>
      </div>

      <button class="link" data-edit-slot style="margin:14px auto 0;display:flex;justify-content:center">
        Editar esta pantalla
      </button>
    `;

    openSheet({
      title: 'Vender puesto',
      body,
      foot: `<button class="btn btn-primary btn-block" data-sell>Vender</button>`,
      onMount(root, api) {
        let months = 1;
        let start = today;

        const dueLine = root.querySelector('[data-due-line]');
        const dueNote = root.querySelector('[data-due-note]');
        const startLabel = root.querySelector('[data-start-label]');
        const startInput = root.querySelector('[data-start-date]');

        const renderDue = () => {
          const due = addPeriod(start, months);
          dueLine.textContent = `Vence el ${fmtLong(due)}`;

          // Si arrancó antes de hoy, se avisa: puede quedar vencida de entrada.
          const atraso = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86400000);
          if (atraso > 0) {
            const vencida = due < today;
            dueNote.textContent = vencida
              ? `Empezó hace ${atraso} día${atraso === 1 ? '' : 's'} · ya está vencida`
              : `Empezó hace ${atraso} día${atraso === 1 ? '' : 's'}`;
            dueNote.style.color = vencida ? 'var(--warn)' : '';
          } else if (atraso < 0) {
            const dias = Math.abs(atraso);
            dueNote.textContent = 'Empieza en ' + dias + ' día' + (dias === 1 ? '' : 's');
            dueNote.style.color = '';
          } else {
            dueNote.textContent = 'Se calcula solo';
            dueNote.style.color = '';
          }
        };

        root.addEventListener('click', async (e) => {
          const m = e.target.closest('[data-months]');
          if (m) {
            months = Number(m.dataset.months) || 1;
            root.querySelectorAll('[data-months]').forEach((b) => b.setAttribute('aria-pressed', String(b === m)));
            renderDue();
            return;
          }

          const ini = e.target.closest('[data-start]');
          if (ini) {
            if (ini.dataset.start === 'today') {
              start = today;
              startInput.value = today;
              startLabel.textContent = 'Otra fecha';
              root.querySelectorAll('[data-start]').forEach((b) => b.setAttribute('aria-pressed', String(b === ini)));
              renderDue();
              return;
            }

            // Calendario del sistema para poner la fecha real de inicio.
            try {
              if (typeof startInput.showPicker === 'function') startInput.showPicker();
              else { startInput.focus(); startInput.click(); }
            } catch (_) { startInput.focus(); startInput.click(); }
            return;
          }

          if (e.target.closest('[data-edit-slot]')) {
            api.close();
            setTimeout(() => openSlotEditSheet({ slotId: slot.id }), 180);
            return;
          }

          if (e.target.closest('[data-sell]')) {
            const client = root.querySelector('[data-client]').value.trim();
            const priceCents = parseAmountToCents(root.querySelector('[data-price]').value);

            try {
              const clientPhone = root.querySelector('[data-phone]').value.trim();
              const nueva = await sellSlot({ slotId: slot.id, client, clientPhone, months, priceCents, startDay: start });
              haptic(18);
              toast(`${client} · vence ${fmtLong(nueva.dueDate)}`);
              api.close();
              refresh();
            } catch (err) {
              toast(err.message || 'No se pudo vender', 'warn');
            }
          }
        });

        startInput.addEventListener('change', () => {
          if (!startInput.value) return;
          start = startInput.value;
          startLabel.textContent = fmtLong(start);
          root.querySelectorAll('[data-start]').forEach((b) => {
            b.setAttribute('aria-pressed', String(b.dataset.start === 'pick'));
          });
          renderDue();
        });

        renderDue();
      }
    });
    return;
  }

  /* ---- Puesto ocupado: cobrar, renovar o suspender ---- */
  const status = saleStatus(sale, today);
  const dias = daysToDue(sale, today);
  const debe = !sale.paidAt;

  const pill = status === 'overdue' || (dias !== null && dias < 0)
    ? '<span class="pill warn">Vencida</span>'
    : debe
      ? '<span class="pill warn">Sin pagar</span>'
      : '<span class="pill ok">Pagada</span>';

  const cuando = dias === 0 ? 'vence hoy'
    : dias === 1 ? 'vence mañana'
      : dias > 1 ? `vence en ${dias} días`
        : `venció hace ${Math.abs(dias)} día${Math.abs(dias) === 1 ? '' : 's'}`;

  const cuentas = (state.accounts || []).map((a) => `
    <button class="chip" data-acc-id="${esc(a.id)}" aria-pressed="${a.id === (state.settings.lastAccountId || 'a-cash')}">
      ${glyph(a.icon || 'wallet')} ${esc(a.name)}
    </button>`).join('');

  const body = `
    <div style="text-align:center;padding:2px 0 14px">
      <div class="dim" style="font-size:12.5px">${esc(service?.name || 'Servicio')} · ${esc(nombre)}</div>
      <div class="num" style="font-size:26px;font-weight:720;margin-top:4px">${esc(fmtMoney(sale.priceCents, sale.currency))}</div>
      <div class="dim" style="margin-top:3px;font-size:12px">${esc(sale.client)} · ${esc(cuando)}</div>
      <div style="margin-top:8px">${pill}</div>
    </div>

    <div class="settings-group">
      <div class="set-row"><span class="ic">${icon('calendar')}</span><span class="grow"><span class="t">${esc(fmtLong(sale.dueDate))}</span><span class="s">Vence</span></span></div>
      <div class="set-row"><span class="ic">${icon('tag')}</span><span class="grow"><span class="t">${esc(sale.client)}</span><span class="s">Cliente</span></span></div>
      <div class="set-row"><span class="ic">${icon('globe')}</span><span class="grow"><span class="t" style="white-space:normal">${esc(sub?.email || 'Sin correo')}</span><span class="s">Cuenta</span></span></div>
      <button class="set-row" data-set-phone>
        <span class="ic">${icon('phone')}</span>
        <span class="grow">
          <span class="t">${sale.clientPhone ? esc(prettyPhone(sale.clientPhone)) : 'Agregar teléfono'}</span>
          <span class="s">Teléfono del cliente</span>
        </span>
      </button>
      ${sale.currency === 'USD' && rate > 0 ? `<div class="set-row">
        <span class="ic">${icon('swap')}</span>
        <span class="grow">
          <span class="t num">≈ ${esc(fmtVes(convert(sale.priceCents, 'USD', 'VES', rate)))}</span>
          <span class="s">Si te paga en bolívares, al cambio de hoy</span>
        </span>
      </div>` : ''}
    </div>

    <button class="set-row" data-wa style="margin-top:10px;width:100%">
      <span class="ic" style="color:var(--income)">${icon('send')}</span>
      <span class="grow">
        <span class="t">Cobrar por WhatsApp</span>
        <span class="s">Manda el vencimiento y el monto</span>
      </span>
      ${icon('chevron', 'chev')}
    </button>

    ${debe ? `
      <div class="field" style="margin-top:16px">
        <span class="field-label">¿En qué cuenta te pagó?</span>
        <div class="chips" data-acc style="flex-wrap:wrap">${cuentas}</div>
      </div>` : ''}

    <div class="field" style="margin-top:${debe ? 14 : 16}px;padding-bottom:10px">
      <span class="field-label">Renovar</span>
      <div class="row" style="gap:8px">
        <button class="btn grow" data-renew="1">+ 1 mes</button>
        <button class="btn grow" data-renew="3">+ 3 meses</button>
      </div>
      <p class="dim" style="font-size:11.5px;margin-top:8px;line-height:1.45">
        Renueva desde el vencimiento (${esc(fmtLong(sale.dueDate))}), no desde hoy.
      </p>
    </div>

    <button class="link" data-edit-slot style="margin:0 auto 12px;display:flex;justify-content:center">
      Editar esta pantalla
    </button>
  `;

  openSheet({
    title: 'Puesto ocupado',
    body,
    foot: `
      <div class="row" style="gap:8px">
        <button class="btn grow" data-release>Suspender</button>
        ${debe ? `<button class="btn grow btn-primary" data-pay>Cobrar</button>` : ''}
      </div>`,
    onMount(root, api) {
      let accountId = state.settings.lastAccountId || 'a-cash';

      root.addEventListener('click', async (e) => {
        const acc = e.target.closest('[data-acc-id]');
        if (acc) {
          accountId = acc.dataset.accId;
          root.querySelectorAll('[data-acc-id]').forEach((b) => b.setAttribute('aria-pressed', String(b === acc)));
          return;
        }

        const ren = e.target.closest('[data-renew]');
        if (ren) {
          try {
            const next = await renewSale(sale.id, Number(ren.dataset.renew) || 1);
            haptic(16);
            toast(`Renovado · vence ${fmtLong(next.dueDate)}`);
            api.close();
            refresh();
          } catch (err) {
            toast(err.message || 'No se pudo renovar', 'warn');
          }
          return;
        }

        if (e.target.closest('[data-set-phone]')) {
          api.close();
          setTimeout(() => openClientPhoneSheet(sale), 180);
          return;
        }

        if (e.target.closest('[data-wa]')) {
          const cuanto = sale.currency === 'USD' && rate > 0
            ? `${fmtMoney(sale.priceCents, sale.currency)} (${fmtVes(convert(sale.priceCents, 'USD', 'VES', rate))} al cambio de hoy)`
            : fmtMoney(sale.priceCents, sale.currency);

          const texto = `Hola ${sale.client}, tu pantalla de ${service?.name || 'streaming'} vence el ${fmtLong(sale.dueDate)}. Son ${cuanto}. ¿Renovamos?`;
          const numero = waPhone(sale.clientPhone);
          const url = `https://wa.me/${numero}?text=${encodeURIComponent(texto)}`;

          if (globalThis.cordova) globalThis.open(url, '_system');
          else globalThis.open(url, '_blank', 'noopener');
          return;
        }

        if (e.target.closest('[data-pay]')) {
          if (!(rate > 0)) { toast('Falta la tasa del día', 'warn'); return; }
          try {
            await paySale(sale.id, { accountId, day: today, rate, rateSource: state.settings.rateSource });
            haptic(20);
            toast(`Cobrado · ${fmtMoney(sale.priceCents, sale.currency)}`);
            api.close();
            refresh();
          } catch (err) {
            toast(err.message || 'No se pudo cobrar', 'warn');
          }
          return;
        }

        if (e.target.closest('[data-edit-slot]')) {
          api.close();
          setTimeout(() => openSlotEditSheet({ slotId: slot.id }), 180);
          return;
        }

        if (e.target.closest('[data-release]')) {
          const ok = await confirmSheet({
            title: '¿Suspender este puesto?',
            message: `${sale.client} deja el puesto y queda libre para otro cliente. La venta queda en el historial.`,
            confirm: 'Suspender'
          });
          if (!ok) return;
          await releaseSale(sale.id);
          toast('Puesto liberado');
          api.close();
          refresh();
        }
      });
    }
  });
}

/** Editar una pantalla: nombre propio y si es perfil o miembro extra. */
export async function openSlotEditSheet({ slotId } = {}) {
  const slots = await listSlots();
  const slot = slots.find((s) => s.id === slotId);
  if (!slot) { toast('Ese puesto ya no existe', 'warn'); return; }

  const porDefecto = slotName(slot);

  const body = `
    <div class="field">
      <label class="field-label" for="sl-name">Nombre (opcional)</label>
      <input class="input" id="sl-name" data-label maxlength="40"
             placeholder="${esc(porDefecto)}" value="${esc(slot.label || '')}" />
      <p class="dim" style="font-size:11.5px;margin-top:7px;line-height:1.5">
        Vacío = se llama "${esc(porDefecto)}". Podés ponerle el nombre que quieras.
      </p>
    </div>

    <div class="field" style="padding-bottom:10px">
      <span class="field-label">¿Qué es?</span>
      <div class="chips">
        <button class="chip" data-type="profile" aria-pressed="${slot.type === 'profile'}">Pantalla</button>
        <button class="chip" data-type="extra" aria-pressed="${slot.type === 'extra'}">Miembro extra</button>
      </div>
      <p class="dim" style="font-size:11.5px;margin-top:8px;line-height:1.45">
        El miembro extra es el que la cuenta da aparte y se cobra más caro.
      </p>
    </div>

    <button class="link" data-del-slot style="margin:4px auto 14px;display:flex;justify-content:center;color:var(--expense)">
      Borrar esta pantalla
    </button>
  `;

  openSheet({
    title: 'Editar pantalla',
    body,
    foot: `<button class="btn btn-primary btn-block" data-save>Guardar</button>`,
    onMount(root, api) {
      let type = slot.type;

      root.addEventListener('click', async (e) => {
        const t = e.target.closest('[data-type]');
        if (t) {
          type = t.dataset.type;
          root.querySelectorAll('[data-type]').forEach((b) => b.setAttribute('aria-pressed', String(b === t)));
          return;
        }

        if (e.target.closest('[data-del-slot]')) {
          const ok = await confirmSheet({
            title: '¿Borrar esta pantalla?',
            message: 'Se quita de la cuenta, que queda con un puesto menos. Si tiene un cliente, primero hay que suspenderlo.',
            confirm: 'Borrar pantalla'
          });
          if (!ok) return;

          try {
            await deleteSlot(slot.id);
            toast('Pantalla borrada');
            api.close();
            refresh();
          } catch (err) {
            toast(err.message || 'No se pudo borrar', 'warn');
          }
          return;
        }

        if (!e.target.closest('[data-save]')) return;

        try {
          await updateSlot(slot.id, { label: root.querySelector('[data-label]').value, type });
          haptic(12);
          toast('Pantalla actualizada');
          api.close();
          refresh();
        } catch (err) {
          toast(err.message || 'No se pudo guardar', 'warn');
        }
      });
    }
  });
}

/** Poner o corregir el teléfono del cliente de una venta. */
export async function openClientPhoneSheet(sale) {
  const body = `
    <div class="field">
      <label class="field-label" for="cp-phone">Teléfono de ${esc(sale.client)}</label>
      <input class="input" id="cp-phone" data-phone inputmode="tel" autocomplete="off" maxlength="20"
             placeholder="0414-1234567" value="${esc(prettyPhone(sale.clientPhone) || '')}" />
      <p class="dim" style="font-size:11.5px;margin-top:7px;line-height:1.5">
        Con el número, el botón de WhatsApp abre el chat directo en vez de
        hacerte buscar el contacto.
      </p>
    </div>
  `;

  openSheet({
    title: 'Teléfono del cliente',
    body,
    foot: `<button class="btn btn-primary btn-block" data-save>Guardar</button>`,
    onMount(root, api) {
      root.querySelector('[data-save]').addEventListener('click', async () => {
        try {
          await setSalePhone(sale.id, root.querySelector('[data-phone]').value);
          haptic(10);
          toast('Teléfono guardado');
          api.close();
          refresh();
        } catch (err) {
          toast(err.message || 'No se pudo guardar', 'warn');
        }
      });
    }
  });
}


/* ---------- Metas de ahorro ---------- */

/** Crear una meta. */
export async function openGoalSheet() {
  const body = `
    <div class="field">
      <label class="field-label" for="g-name">¿Para qué estás juntando?</label>
      <input class="input" id="g-name" data-name maxlength="60" placeholder="Ej. Nevera nueva" />
    </div>
    <div class="field">
      <span class="field-label">¿Cuánto querés juntar?</span>
      <div class="row" style="gap:8px;align-items:center">
        <input class="input num grow" data-target inputmode="decimal" placeholder="0,00" style="font-weight:700" />
        <div class="seg accent" data-cur-switch style="max-width:132px;flex:none">
          <button data-cur="VES" aria-selected="true">Bs</button>
          <button data-cur="USD" aria-selected="false">$</button>
        </div>
      </div>
    </div>
  `;

  openSheet({
    title: 'Nueva meta',
    body,
    foot: `<button class="btn btn-primary btn-block" data-save>Crear meta</button>`,
    onMount(root, api) {
      let currency = 'VES';

      root.addEventListener('click', async (e) => {
        const cur = e.target.closest('[data-cur]');
        if (cur) {
          currency = cur.dataset.cur;
          root.querySelectorAll('[data-cur]').forEach((b) => b.setAttribute('aria-selected', String(b === cur)));
          return;
        }

        if (!e.target.closest('[data-save]')) return;

        try {
          await addGoal({
            name: root.querySelector('[data-name]').value,
            targetCents: parseAmountToCents(root.querySelector('[data-target]').value),
            currency
          });
          haptic(14);
          toast('Meta creada');
          api.close();
          refresh();
        } catch (err) {
          toast(err.message || 'No se pudo crear', 'warn');
        }
      });
    }
  });
}

/** Detalle de una meta: lo que llevás y aportar. */
export async function openGoalDetail(goal) {
  const g = normalizeGoal(goal);
  const salvado = goalSavedCents(g);
  const falta = goalLeftCents(g);
  const prog = Math.round(goalProgress(g) * 100);

  const body = `
    <div style="text-align:center;padding:2px 0 14px">
      <div class="dim" style="font-size:12.5px">${esc(g.name)}</div>
      <div class="num" style="font-size:27px;font-weight:720;margin-top:4px">${esc(money(salvado, g.currency))}</div>
      <div class="dim" style="margin-top:3px;font-size:12px">de ${esc(money(g.targetCents, g.currency))}</div>
      <div class="rank-track" style="margin:12px auto 0;display:block;max-width:220px">
        <span class="rank-fill" style="display:block;width:${prog}%;background:${falta === 0 ? 'var(--income)' : 'var(--accent)'}"></span>
      </div>
      <div class="dim" style="font-size:11.5px;margin-top:8px">${falta === 0 ? 'Completa' : `${prog}% · faltan ${esc(money(falta, g.currency))}`}</div>
    </div>

    <div class="field">
      <span class="field-label">Aportar ahora</span>
      <div class="row" style="gap:8px;align-items:center">
        <input class="input num grow" data-amount inputmode="decimal" placeholder="0,00" style="font-size:19px;font-weight:700" />
        <button class="btn btn-sm" data-all style="flex:none">Todo</button>
      </div>
    </div>

    ${g.contributions.length ? `
      <div class="settings-group" style="margin-top:6px">
        ${[...g.contributions].reverse().slice(0, 6).map((c) => `
          <div class="set-row">
            <span class="ic">${icon('check')}</span>
            <span class="grow">
              <span class="t num">${esc(money(c.amountCents, g.currency))}</span>
              <span class="s">${esc(fmtLong(c.day))}</span>
            </span>
          </div>`).join('')}
      </div>` : ''}

    <button class="link" data-del-goal style="margin:14px auto 12px;display:flex;justify-content:center;color:var(--expense)">
      Borrar esta meta
    </button>
  `;

  openSheet({
    title: 'Meta de ahorro',
    body,
    foot: `<button class="btn btn-primary btn-block" data-add>Aportar</button>`,
    onMount(root, api) {
      const amtEl = root.querySelector('[data-amount]');

      root.addEventListener('click', async (e) => {
        if (e.target.closest('[data-all]')) {
          amtEl.value = centsToPlain(falta > 0 ? falta : 0);
          return;
        }

        if (e.target.closest('[data-del-goal]')) {
          const ok = await confirmSheet({
            title: '¿Borrar esta meta?',
            message: 'Se borra la meta y sus aportes. No toca tus gastos ni tus ingresos.',
            confirm: 'Borrar meta'
          });
          if (!ok) return;
          await deleteGoal(g.id);
          toast('Meta borrada');
          api.close();
          refresh();
          return;
        }

        if (!e.target.closest('[data-add]')) return;

        try {
          const next = await addToGoal(g.id, { amountCents: parseAmountToCents(amtEl.value) });
          haptic(16);
          toast(goalLeftCents(next) === 0 ? 'Meta completa' : `Aportado · faltan ${money(goalLeftCents(next), g.currency)}`);
          api.close();
          refresh();
        } catch (err) {
          toast(err.message || 'No se pudo aportar', 'warn');
        }
      });
    }
  });
}

/* ---------- Respaldo en la nube ---------- */

/** Pantalla del respaldo: entrar, subir y recuperar. */
export async function openCloudSheet() {
  const sesion = await getSession();
  const url = cloudBaseUrl(state.settings);

  const cuando = (t) => {
    if (!t) return 'nunca';
    const min = Math.round((Date.now() - t) / 60000);
    if (min < 1) return 'recién';
    if (min < 60) return `hace ${min} min`;
    const h = Math.round(min / 60);
    if (h < 24) return `hace ${h} h`;
    const d = Math.round(h / 24);
    return `hace ${d} día${d === 1 ? '' : 's'}`;
  };

  const entra = `
      <div class="seg accent" data-cloud-mode role="tablist" aria-label="Entrar o crear cuenta" style="margin:2px 0 14px">
        <button role="tab" data-mode="login" aria-selected="true">Entrar</button>
        <button role="tab" data-mode="register" aria-selected="false">Crear cuenta</button>
      </div>

      <div class="field">
        <label class="field-label" for="cl-email">Correo</label>
        <input class="input" id="cl-email" data-email type="email" autocomplete="username"
               inputmode="email" placeholder="tu@correo.com" />
      </div>
      <div class="field">
        <label class="field-label" for="cl-pass">Contraseña</label>
        <input class="input" id="cl-pass" data-pass type="password" autocomplete="current-password" />
      </div>
      <div class="field" data-code-field hidden>
        <label class="field-label" for="cl-code">Código de invitación</label>
        <input class="input" id="cl-code" data-code autocomplete="off" spellcheck="false"
               placeholder="Te lo da quien te pasó la app" />
      </div>
      <p class="dim" style="font-size:11.5px;line-height:1.5;padding:0 2px">
        ${esc(url)}
      </p>`;

  const dentro = `
      <div class="settings-group">
        <div class="set-row">
          <span class="ic">${icon('globe')}</span>
          <span class="grow">
            <span class="t">${esc(sesion.email)}</span>
            <span class="s">Sesión iniciada</span>
          </span>
        </div>
        <div class="set-row">
          <span class="ic">${icon('check')}</span>
          <span class="grow">
            <span class="t">Último respaldo ${esc(cuando(sesion.last))}</span>
            <span class="s">${esc(url)}</span>
          </span>
        </div>
      </div>

      <button class="link" data-logout style="margin:16px auto 0;display:flex;justify-content:center;color:var(--expense)">
        Cerrar sesión
      </button>`;

  const body = sesion.token
    ? dentro
    : entra;

  const foot = sesion.token
    ? `<div class="row" style="gap:8px">
         <button class="btn grow" data-download>Recuperar</button>
         <button class="btn btn-primary grow" data-upload>Subir ahora</button>
       </div>`
    : `<button class="btn btn-primary btn-block" data-submit>Entrar</button>`;

  openSheet({
    title: 'Respaldo en la nube',
    body,
    foot,
    onMount(root, api) {
      const botones = () => root.querySelectorAll('button[data-login],button[data-upload],button[data-download],button[data-logout]');

      let modo = 'login';

      const pintarModo = () => {
        root.querySelectorAll('[data-mode]').forEach((b) => {
          b.setAttribute('aria-selected', String(b.dataset.mode === modo));
        });
        const campo = root.querySelector('[data-code-field]');
        if (campo) campo.hidden = modo !== 'register';
        const txt = root.querySelector('[data-submit]');
        if (txt) txt.textContent = modo === 'register' ? 'Crear cuenta' : 'Entrar';
      };

      root.addEventListener('click', async (e) => {
        const modoBtn = e.target.closest('[data-mode]');
        if (modoBtn) {
          modo = modoBtn.dataset.mode;
          pintarModo();
          return;
        }

        if (e.target.closest('[data-submit]')) {
          const btn = e.target.closest('[data-submit]');
          btn.disabled = true;

          try {
            if (modo === 'register') {
              await cloudRegister(
                state.settings,
                root.querySelector('[data-email]').value,
                root.querySelector('[data-pass]').value,
                root.querySelector('[data-code]').value
              );
              haptic(12);
              toast('Cuenta creada · ya estás conectado');
              api.close();
              refresh();
              return;
            }

            // --- entrar ---
            const res = await cloudLogin(
              state.settings,
              root.querySelector('[data-email]').value,
              root.querySelector('[data-pass]').value
            );
            haptic(12);

            if (res.tieneRespaldo) {
              const ok = await confirmSheet({
                title: '¿Recuperar lo que hay en la nube?',
                message: 'Hay un respaldo del servidor. Reemplaza lo que tengas en este teléfono.',
                confirm: 'Recuperar'
              });
              if (ok) {
                const bajado = await downloadBackup(state.settings);
                if (bajado.data) {
                  await db.importAll(bajado.data);
                  toast('Respaldo recuperado');
                }
              }
            } else {
              toast('Sesión iniciada · todavía no hay respaldo en el servidor');
            }

            api.close();
            refresh();
          } catch (err) {
            btn.disabled = false;
            toast(err.message || (modo === 'register' ? 'No se pudo crear la cuenta' : 'No se pudo iniciar sesión'), 'warn');
          }
          return;
        }

        if (e.target.closest('[data-login]')) {
          const btn = e.target.closest('[data-login]');
          btn.disabled = true;
          try {
            const res = await cloudLogin(
              state.settings,
              root.querySelector('[data-email]').value,
              root.querySelector('[data-pass]').value
            );
            haptic(12);

            if (res.tieneRespaldo) {
              const ok = await confirmSheet({
                title: '¿Recuperar lo que hay en la nube?',
                message: `Hay un respaldo del servidor. Reemplaza lo que tengas en este teléfono.`,
                confirm: 'Recuperar'
              });
              if (ok) {
                const bajado = await downloadBackup(state.settings);
                if (bajado.data) {
                  await db.importAll(bajado.data);
                  toast('Respaldo recuperado');
                } else {
                  toast('En el servidor no había nada');
                }
              }
            } else {
              toast('Sesión iniciada · todavía no hay respaldo en el servidor');
            }

            api.close();
            refresh();
          } catch (err) {
            btn.disabled = false;
            toast(err.message || 'No se pudo iniciar sesión', 'warn');
          }
          return;
        }

        if (e.target.closest('[data-upload]')) {
          const btn = e.target.closest('[data-upload]');
          btn.disabled = true;
          try {
            const res = await uploadBackup(state.settings);
            haptic(14);
            toast(`Subido · ${(res.bytes / 1024).toFixed(0)} KB`);
            api.close();
            refresh();
          } catch (err) {
            btn.disabled = false;
            toast(err.message || 'No se pudo subir', 'warn');
          }
          return;
        }

        if (e.target.closest('[data-download]')) {
          const btn = e.target.closest('[data-download]');
          btn.disabled = true;
          try {
            const bajado = await downloadBackup(state.settings);
            if (!bajado.data) {
              toast('En el servidor no hay nada guardado');
              btn.disabled = false;
              return;
            }

            const ok = await confirmSheet({
              title: '¿Reemplazar este teléfono con el respaldo?',
              message: 'Lo que tengas acá se reemplaza por lo que está en la nube. No se puede deshacer.',
              confirm: 'Recuperar'
            });
            if (!ok) { btn.disabled = false; return; }

            await db.importAll(bajado.data);
            haptic(16);
            toast('Respaldo recuperado');
            api.close();
            refresh();
          } catch (err) {
            btn.disabled = false;
            toast(err.message || 'No se pudo recuperar', 'warn');
          }
          return;
        }

        if (e.target.closest('[data-logout]')) {
          const ok = await confirmSheet({
            title: '¿Cerrar sesión?',
            message: 'Deja de subir el respaldo. Tus datos siguen en el teléfono y en el servidor.',
            confirm: 'Cerrar sesión'
          });
          if (!ok) return;
          await cloudLogout();
          api.close();
          refresh();
        }
      });
    }
  });
}
