/* Ajustes: preferencias, categorías, cuentas, respaldo y datos. */

import { state, saveSettings, cat, catsOf } from '../store.js';
import { db, uid } from '../lib/db.js';
import { esc, icon, glyph, toast, openSheet, confirmSheet, download, stamp, haptic } from '../ui.js';
import * as R from '../lib/rates.js';
import { getKey, setKey, maskKey, testConnection } from '../lib/ai.js';
import { getRules } from '../lib/learn.js';
import { PRESETS, swatchFor } from '../lib/palette.js';
import { APP_VERSION } from '../lib/version.js';
import { checkForUpdate, isNewer } from '../lib/update.js';
import { refresh } from '../router.js';


export async function render() {
  const s = state.settings;
  const cats = state.cats;
  const counts = { expense: cats.filter((c) => c.kind === 'expense').length, income: cats.filter((c) => c.kind === 'income').length };
  const txCount = (await db.all('tx')).filter((t) => !t.deletedAt).length;
  const coverage = await R.coverage();
  const p = state.persistence;
  const aiMask = maskKey(await getKey());
  const aiRules = await getRules();

  // Diagnóstico de entorno: sirve para verificar en el teléfono que el
  // WebView permite IndexedDB y si el plugin de cámara está presente.
  const idbOk = typeof globalThis.indexedDB !== 'undefined';
  const native = !!(globalThis.cordova || globalThis.Capacitor);
  const cameraOk = !!(globalThis.Camera || globalThis.navigator?.camera);
  const origin = globalThis.location?.origin;
  const originLabel = !origin || origin === 'null'
    ? `origen local (${String(globalThis.location?.href || '').split('/').slice(0, 3).join('/') || 'desconocido'})`
    : origin;

  return {
    html: `
      <header class="topbar">
        <div>
          <h1>Ajustes</h1>
          <div class="sub">${txCount} movimiento${txCount === 1 ? '' : 's'} guardado${txCount === 1 ? '' : 's'}</div>
        </div>
      </header>

      <div class="seg" data-settings-tab role="tablist" aria-label="Sección de ajustes" style="margin-top:2px">
        <button role="tab" data-val="prefs" aria-selected="true">Preferencias</button>
        <button role="tab" data-val="data" aria-selected="false">Datos</button>
      </div>

      <div data-panel="prefs">
      <div class="field" style="margin-top:2px">
        <label class="field-label" for="s-name">Tu nombre (para el saludo)</label>
        <input class="input" id="s-name" data-name placeholder="Ej. Daniel" value="${esc(s.name || '')}" autocomplete="given-name" />
      </div>

      <div class="field">
        <span class="field-label">Moneda con la que abre el registro</span>
        <div class="seg" data-seg="defaultCurrency">
          <button data-val="VES" aria-selected="${s.defaultCurrency === 'VES'}">Bolívares</button>
          <button data-val="USD" aria-selected="${s.defaultCurrency === 'USD'}">Dólares</button>
        </div>
        <span class="dim" style="font-size:11.5px;display:block;margin-top:7px">
          Se actualiza sola con la última moneda que uses. Puedes cambiarla en el
          propio registro, con el selector Bs / $ debajo del monto.
        </span>
      </div>

      <div class="field">
        <span class="field-label">Tasa que uso por defecto</span>
        <div class="seg" data-seg="rateSource">
          <button data-val="binance" aria-selected="${s.rateSource === 'binance'}">Promedio</button>
          <button data-val="bcv" aria-selected="${s.rateSource === 'bcv'}">BCV</button>
        </div>
        <p class="dim" style="font-size:11.5px;margin-top:7px;line-height:1.5">
          El promedio es el paralelo: lo que consigues en la calle. BCV es la
          referencia oficial.
        </p>
      </div>

      <div class="field">
        <span class="field-label">Tema</span>
        <div class="seg" data-seg="theme">
          <button data-val="dark" aria-selected="${s.theme === 'dark'}">Oscuro</button>
          <button data-val="light" aria-selected="${s.theme === 'light'}">Claro</button>
          <button data-val="auto" aria-selected="${s.theme === 'auto'}">Auto</button>
        </div>
      </div>

      <div class="field">
        <span class="field-label">Color de la app</span>
        <div class="chips" data-palette style="gap:8px;flex-wrap:wrap;overflow:visible">
          ${PRESETS.map((p) => {
            const on = (s.palette || 'default') === p.id;
            return `<button class="chip" data-palette-id="${p.id}" aria-pressed="${on}"
              style="${on ? 'border-color:var(--accent);box-shadow:0 0 0 1px var(--accent)' : ''}">
              <span style="width:13px;height:13px;border-radius:50%;flex:none;background:${swatchFor(p, s.theme === 'light' ? 'light' : 'dark')};
                ${p.id === 'default' ? 'box-shadow:0 0 0 1px rgba(255,255,255,.25) inset' : ''}"></span>
              ${esc(p.name)}
            </button>`;
          }).join('')}
        </div>
        <div style="display:flex;align-items:center;gap:11px;margin-top:12px">
          <input type="color" data-accent-color value="${esc(s.customColor || '#22D3EE')}"
                 aria-label="Elegir un color"
                 style="width:44px;height:44px;padding:0;border:1px solid var(--line);border-radius:12px;background:transparent;flex:none" />
          <div class="grow">
            <div style="font-size:13.5px;font-weight:600">Color personalizado</div>
            <div class="dim" style="font-size:11.5px;line-height:1.45">
              Cualquier color. La app ajusta el fondo y el texto para que se lea bien.
            </div>
          </div>
        </div>
      </div>

      <div class="field">
        <label class="field-label" for="s-api">Servidor de tasas (avanzado)</label>
        <input class="input" id="s-api" data-api inputmode="url" autocomplete="off" spellcheck="false"
               placeholder="${R.DEFAULT_ENDPOINT}"
               value="${esc(s.apiEndpoint || '')}" />
        <p class="dim" style="font-size:11.5px;margin-top:7px;line-height:1.5">
          Vacío usa <code>ve.dolarapi.com</code> (oficial + paralelo), que es la
          ruta por defecto y funciona igual en la web y en el APK. Solo cambialo
          si tenés tu propia Function.
        </p>
      </div>

      <section class="sec">
        <div class="sec-head"><span class="sec-title">Tasas</span></div>
        <div class="settings-group">
          <button class="set-row" data-act="open-rate">
            <span class="ic">${icon('swap')}</span>
            <span class="grow">
              <span class="t">Tasa del día</span>
              <span class="s">BCV ${R.state.bcv ? R.state.bcv.toFixed(2).replace('.', ',') : '—'} · Promedio ${R.state.binance ? R.state.binance.toFixed(2).replace('.', ',') : '—'}</span>
            </span>
            <span class="v">${R.state.manual ? 'Manual' : R.state.stale ? 'Vieja' : 'Al día'}</span>
            ${icon('chevron', 'chev')}
          </button>
          <button class="set-row" data-act="refresh-rates">
            <span class="ic">${icon('refresh')}</span>
            <span class="grow"><span class="t">Actualizar ahora</span><span class="s">${coverage.count} día(s) de tasas guardadas</span></span>
          </button>
        </div>
      </section>

      <section class="sec">
        <div class="sec-head"><span class="sec-title">Recordatorios</span></div>
        <div class="settings-group">
          <button class="set-row" data-act="toggle-reminder">
            <span class="ic">${icon('clock')}</span>
            <span class="grow">
              <span class="t">Recordatorio diario</span>
              <span class="s">Todos los días a las ${esc(s.reminderTime || '21:00')} · ${native ? 'avisa aunque no hayas registrado' : 'solo en la app instalada'}</span>
            </span>
            <span class="v" style="color:${s.reminderEnabled ? 'var(--income)' : 'var(--text-3)'}">
              ${s.reminderEnabled ? 'Activado' : 'Apagado'}
            </span>
          </button>
          ${!native ? `<div class="set-row" style="opacity:.75">
            <span class="ic">${icon('phone')}</span>
            <span class="grow">
              <span class="t">En el navegador no suena</span>
              <span class="s">Las notificaciones programadas necesitan la app instalada (APK)</span>
            </span>
          </div>` : ''}
          <button class="set-row" data-act="toggle-debt-reminder">
            <span class="ic">${icon('debt')}</span>
            <span class="grow">
              <span class="t">Aviso de deudas</span>
              <span class="s">Un día antes del vencimiento, a las 9:00</span>
            </span>
            <span class="v" style="color:${s.debtRemindersEnabled ? 'var(--income)' : 'var(--text-3)'}">
              ${s.debtRemindersEnabled ? 'Activado' : 'Apagado'}
            </span>
          </button>
          <button class="set-row" data-act="toggle-weekly-summary">
            <span class="ic">${icon('chart')}</span>
            <span class="grow">
              <span class="t">Resumen semanal</span>
              <span class="s">Los domingos al mediodía, cómo te fue en la semana</span>
            </span>
            <span class="v" style="color:${s.weeklySummaryEnabled ? 'var(--income)' : 'var(--text-3)'}">
              ${s.weeklySummaryEnabled ? 'Activado' : 'Apagado'}
            </span>
          </button>
        </div>
      </section>

      <section class="sec">
        <div class="sec-head"><span class="sec-title">Asistente (IA)</span></div>
        <div class="field">
          <label class="field-label" for="s-ai">API key de DeepSeek</label>
          <input class="input" id="s-ai" data-ai-key type="password" autocomplete="off" spellcheck="false"
                 placeholder="${aiMask ? `Guardada: ${esc(aiMask)}` : 'sk-…'}" value="" />
          <p class="dim" style="font-size:11.5px;margin-top:7px;line-height:1.5">
            ${aiMask
              ? `Ya hay una clave guardada (${esc(aiMask)}). Escribí otra para reemplazarla.`
              : 'Se guarda solo en este teléfono y no se incluye en los respaldos.'}
            Se usa para ordenar los recibos con DeepSeek cuando hay internet.
          </p>
        </div>
        <div class="settings-group">
          <button class="set-row" data-act="test-ai">
            <span class="ic">${icon('spark')}</span>
            <span class="grow">
              <span class="t">Probar conexión</span>
              <span class="s">Consulta el catálogo de modelos · no gasta tokens</span>
            </span>
            <span class="v" style="color:${aiMask ? 'var(--income)' : 'var(--text-3)'}">
              ${aiMask ? 'Configurada' : 'Falta la clave'}
            </span>
          </button>
          ${aiMask ? `<button class="set-row" data-act="clear-ai-key">
            <span class="ic">${icon('trash')}</span>
            <span class="grow">
              <span class="t" style="color:var(--expense)">Borrar la clave</span>
              <span class="s">Este teléfono deja de usar la IA</span>
            </span>
          </button>` : ''}
          ${aiRules.length ? `<button class="set-row" data-act="clear-rules">
            <span class="ic">${icon('target')}</span>
            <span class="grow">
              <span class="t">Lo que aprendió</span>
              <span class="s">${aiRules.length} regla${aiRules.length === 1 ? '' : 's'} de tus correcciones · se aplican sin llamar al modelo</span>
            </span>
            <span class="v">Borrar</span>
          </button>` : ''}
        </div>
      </section>

      </div>

      <div data-panel="data" style="display:none">
      <section class="sec">
        <div class="sec-head"><span class="sec-title">Organización</span></div>
        <div class="settings-group">
          <button class="set-row" data-act="open-cats">
            <span class="ic">${icon('tag')}</span>
            <span class="grow"><span class="t">Categorías</span><span class="s">${counts.expense} de gasto · ${counts.income} de ingreso</span></span>
            ${icon('chevron', 'chev')}
          </button>
          <button class="set-row" data-act="open-accounts">
            <span class="ic">${icon('wallet')}</span>
            <span class="grow"><span class="t">Cuentas</span><span class="s">${state.accounts.length} cuentas</span></span>
            ${icon('chevron', 'chev')}
          </button>
        </div>
      </section>

      <section class="sec">
        <div class="sec-head"><span class="sec-title">Tus datos</span></div>
        <div class="settings-group">
          <button class="set-row" data-act="open-cloud">
        <span class="ic">${icon('globe')}</span>
        <span class="grow"><span class="t">Respaldo en la nube</span><span class="s">Entrar con tu cuenta y subir todo · solo por Wi-Fi</span></span>
        ${icon('chevron', 'chev')}
      </button>
      <button class="set-row" data-act="export-json">
            <span class="ic">${icon('download')}</span>
            <span class="grow"><span class="t">Respaldar todo</span><span class="s">Archivo JSON con movimientos, tasas y ajustes</span></span>
          </button>
          <button class="set-row" data-act="export-csv">
            <span class="ic">${icon('file')}</span>
            <span class="grow"><span class="t">Exportar a Excel/CSV</span><span class="s">Compatible con Google Sheets y Excel</span></span>
          </button>
          <button class="set-row" data-act="import">
            <span class="ic">${icon('upload')}</span>
            <span class="grow"><span class="t">Restaurar respaldo</span><span class="s">Reemplaza lo que haya con el archivo</span></span>
          </button>
          <input type="file" accept="application/json,.json" data-file hidden />
        </div>
        <p class="dim" style="font-size:11.5px;line-height:1.5;margin-top:9px;padding:0 4px;display:flex;gap:6px;align-items:flex-start">
          <span style="flex:none;color:${p?.persisted ? 'var(--income)' : 'var(--warn)'};display:flex;margin-top:1px">
            ${icon(p?.persisted ? 'check' : 'alert', 'ico-sm')}
          </span>
          <span>
            ${p?.persisted
              ? 'Almacenamiento protegido: el navegador no borrará tus datos automáticamente.'
              : 'El navegador puede borrar los datos si se queda sin espacio. Haz respaldos de vez en cuando.'}
            ${p?.usage ? `<br>Usando ${(p.usage / 1048576).toFixed(1)} MB${p.quota ? ` de ${(p.quota / 1073741824).toFixed(1)} GB` : ''}.` : ''}
          </span>
        </p>
      </section>

      <section class="sec">
        <div class="sec-head"><span class="sec-title">Actualizaciones</span></div>
        <div class="field">
          <label class="field-label" for="s-upd">Dirección del actualizador</label>
          <input class="input" id="s-upd" data-update-url inputmode="url" autocomplete="off" spellcheck="false"
                 placeholder="https://cuanto.pages.dev" value="${esc(s.updateUrl || '')}" />
          <p class="dim" style="font-size:11.5px;margin-top:7px;line-height:1.5">
            Donde se publican <code>version.json</code> y el APK. Por defecto es
            <code>update.cuanto.neoweb.lat</code>. Vacío = la app no busca actualizaciones.
            Se consulta una vez al día.
          </p>
        </div>
        <div class="settings-group">
          <button class="set-row" data-act="check-update">
            <span class="ic">${icon('refresh')}</span>
            <span class="grow">
              <span class="t">Versión ${esc(APP_VERSION)}</span>
              <span class="s">${state.update?.hasUpdate
                ? `Hay una más nueva: ${esc(state.update.latest)}`
                : 'Buscar actualización'}</span>
            </span>
            <span class="v">${state.update?.hasUpdate ? 'Buscar' : 'Revisar'}</span>
          </button>
          ${state.update?.hasUpdate ? `<button class="set-row" data-act="do-update">
            <span class="ic">${icon('download')}</span>
            <span class="grow">
              <span class="t" style="color:var(--accent)">Descargar ${esc(state.update.latest)}</span>
              <span class="s">Se abre el navegador y se instala encima</span>
            </span>
            <span class="v">${icon('chevron', 'chev')}</span>
          </button>` : ''}
        </div>
      </section>

      <section class="sec">
        <div class="sec-head"><span class="sec-title">Sistema</span></div>
        <div class="settings-group">
          <div class="set-row">
            <span class="ic">${icon('phone')}</span>
            <span class="grow">
              <span class="t">${native ? 'App nativa' : 'Web'}</span>
              <span class="s">${esc(originLabel)}</span>
            </span>
            <span class="v" style="color:${idbOk ? 'var(--income)' : 'var(--expense)'}">
              ${idbOk ? 'IndexedDB OK' : 'sin IndexedDB'}
            </span>
          </div>
          ${cameraOk ? '' : `<div class="set-row">
            <span class="ic">${icon('camera')}</span>
            <span class="grow"><span class="t">Cámara nativa no detectada</span><span class="s">Se usará el selector de archivos del sistema</span></span>
          </div>`}
        </div>
        ${idbOk ? '' : `<p class="dim" style="font-size:11.5px;line-height:1.5;margin-top:9px;padding:0 4px;color:var(--warn)">
          Sin IndexedDB no se puede guardar nada. En Cordova, revisa que
          <code>config.xml</code> use <code>scheme=https</code> y <code>hostname=localhost</code>.
        </p>`}
      </section>

      <section class="sec">
        <div class="settings-group">
          <button class="set-row" data-act="wipe">
            <span class="ic">${icon('trash')}</span>
            <span class="grow"><span class="t" style="color:var(--expense)">Borrar todos los datos</span><span class="s">Empieza de cero en este dispositivo</span></span>
          </button>
        </div>
      </section>

      <p class="dim" style="text-align:center;font-size:11px;margin:22px 0 6px;line-height:1.6">
        Cuánto ${APP_VERSION} · funciona sin internet<br>
        Hecho para llevar las cuentas en bolívares y dólares.
      </p>
      </div>
    `,
    after(root) {
      // Dos pantallas en una: preferencias arriba, datos abajo.
      root.querySelectorAll('[data-settings-tab] [data-val]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const cual = btn.dataset.val;
          root.querySelectorAll('[data-settings-tab] [data-val]').forEach((b) => {
            b.setAttribute('aria-selected', String(b === btn));
          });
          root.querySelectorAll('[data-panel]').forEach((p) => {
            p.style.display = p.dataset.panel === cual ? '' : 'none';
          });
          window.scrollTo({ top: 0, behavior: 'instant' });
        });
      });

      const nameInput = root.querySelector('[data-name]');
      nameInput.addEventListener('change', () => saveSettings({ name: nameInput.value.trim() }));

      // Dirección del actualizador: se guarda al salir del campo.
      const updInput = root.querySelector('[data-update-url]');
      updInput?.addEventListener('change', async () => {
        const url = updInput.value.trim();
        await saveSettings({ updateUrl: url });
        if (/^https?:\/\//i.test(url)) {
          toast('Guardado · buscando…');
          checkForUpdate(url, { force: true }).then((res) => {
            if (res.ok && res.hasUpdate) toast(`Hay una versión nueva: ${res.latest}`);
            else if (res.ok) toast('Ya estás en la última');
            else toast(`No pude comprobar: ${res.reason}`, 'warn');
            refresh();
          });
        } else {
          toast('Actualizador desactivado');
        }
      });

      const apiInput = root.querySelector('[data-api]');      apiInput.addEventListener('change', async () => {
        const url = apiInput.value.trim();
        await saveSettings({ apiEndpoint: url });
        if (/^https?:\/\//i.test(url)) {
          toast('Servidor guardado · probando…');
          R.refresh({ force: true });
        } else {
          toast('Usando el servidor por defecto');
        }
      });

      // Clave de DeepSeek: se guarda al escribir, y se prueba en el acto.
      const aiInput = root.querySelector('[data-ai-key]');
      aiInput?.addEventListener('change', async () => {
        const raw = aiInput.value.trim();
        if (!raw) return; // vacío = no tocar la que ya está

        await setKey(raw);
        aiInput.value = '';
        toast('Clave guardada · probando…');

        const res = await testConnection(raw);
        if (res.ok) {
          toast(`Conectado con DeepSeek${res.models?.length ? ` · ${res.models.length} modelos` : ''}`);
        } else {
          toast(`No funcionó: ${res.error}`, 'warn');
        }
        refresh();
      });

      // Color de la app: presets y color libre.
      root.querySelectorAll('[data-palette-id]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          await saveSettings({ palette: btn.dataset.paletteId });
          refresh();
        });
      });

      const accentInput = root.querySelector('[data-accent-color]');
      accentInput?.addEventListener('change', async () => {
        await saveSettings({ palette: 'custom', customColor: accentInput.value });
        refresh();
      });

      root.querySelectorAll('[data-seg]').forEach((seg) => {
        seg.querySelectorAll('[data-val]').forEach((btn) => {
          btn.addEventListener('click', async () => {
            seg.querySelectorAll('[data-val]').forEach((b) => b.setAttribute('aria-selected', String(b === btn)));
            await saveSettings({ [seg.dataset.seg]: btn.dataset.val });
            haptic(8);
          });
        });
      });

      root.querySelector('[data-file]').addEventListener('change', async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        try {
          const text = await file.text();
          const data = JSON.parse(text);
          if (data.app !== 'cuanto') throw new Error('El archivo no es un respaldo de Cuánto');
          const ok = await confirmSheet({
            title: '¿Restaurar respaldo?',
            message: `Se importarán ${data.transactions?.length || 0} movimientos. Los datos actuales con el mismo ID se sobrescriben.`,
            confirm: 'Restaurar',
            danger: false
          });
          if (!ok) return;
          await db.importAll(data);
          toast('Respaldo restaurado');
          refresh();
        } catch (err) {
          toast(err.message || 'Archivo inválido', 'warn');
        } finally {
          e.target.value = '';
        }
      });
    }
  };
}

/* ---------- Exportaciones ---------- */

export async function exportJson() {
  const data = await db.exportAll();
  download(`cuanto-respaldo-${stamp()}.json`, JSON.stringify(data, null, 2));
  toast('Respaldo descargado');
}

export async function exportCsv() {
  const all = (await db.all('tx')).filter((t) => !t.deletedAt).sort((a, b) => a.day.localeCompare(b.day) || a.ts - b.ts);
  const head = ['fecha', 'tipo', 'categoria', 'cuenta', 'monto_bs', 'monto_usd', 'tasa', 'fuente_tasa', 'nota'];
  const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = [head.join(',')];
  for (const t of all) {
    const c = cat(t.categoryId);
    const acc = state.accounts.find((a) => a.id === t.accountId);
    lines.push([
      t.day,
      t.kind === 'income' ? 'ingreso' : 'gasto',
      q(c.name),
      q(acc?.name || ''),
      (t.amountVes / 100).toFixed(2),
      (t.amountUsd / 100).toFixed(2),
      t.rateUsed.toFixed(4),
      t.rateSource,
      q(t.note || '')
    ].join(','));
  }
  download(`cuanto-movimientos-${stamp()}.csv`, `\uFEFF${lines.join('\r\n')}`, 'text/csv;charset=utf-8');
  toast('CSV descargado');
}

/* ---------- Categorías ---------- */

const EMOJIS = ['food','cart','bag','bus','fuel','bolt','pill','glass','candy','tv','house','box','briefcase','laptop','tag','send','gift','plus-circle','cash','bank','phone','card','globe','coin','wallet','camera','note','clock','sun','leaf'];

function iconPicker(picked) {
  return `
    <div style="display:grid;grid-template-columns:repeat(6,1fr);gap:6px">
      ${EMOJIS.map((name) => `<button class="chip" data-em="${name}" aria-pressed="${name === picked}"
         style="height:44px;justify-content:center;padding:0" aria-label="${name}">${icon(name)}</button>`).join('')}
    </div>`;
}

export function openCategoriesSheet() {
  openSheet({
    title: 'Categorías',
    body: `
      <div class="seg" data-cat-kind style="margin-bottom:12px">
        <button data-kind="expense" aria-selected="true">Gastos</button>
        <button data-kind="income" aria-selected="false">Ingresos</button>
      </div>
      <div data-cat-list></div>
      <div style="height:12px"></div>
    `,
    foot: `<button class="btn btn-primary btn-block" data-add>${icon('plus')} Nueva categoría</button>`,
    onMount(root, api) {
      let kind = 'expense';
      const list = root.querySelector('[data-cat-list]');

      const paint = () => {
        list.innerHTML = `<div class="settings-group">
          ${catsOf(kind).map((c) => `
            <div class="set-row" style="padding:10px 14px">
              <span class="ic" style="background:${c.color}1a">${glyph(c.icon)}</span>
              <span class="grow"><span class="t">${esc(c.name)}</span></span>
              ${c.system ? '<span class="dim" style="font-size:10.5px">base</span>'
                : `<button class="icon-btn sm ghost" data-del="${esc(c.id)}" aria-label="Borrar">${icon('close')}</button>`}
            </div>`).join('')}
        </div>`;
      };
      paint();

      root.querySelectorAll('[data-kind]').forEach((b) => b.addEventListener('click', () => {
        kind = b.dataset.kind;
        root.querySelectorAll('[data-kind]').forEach((x) => x.setAttribute('aria-selected', String(x === b)));
        paint();
      }));

      root.addEventListener('click', async (e) => {
        const del = e.target.closest('[data-del]');
        if (del) {
          const id = del.dataset.del;
          const used = (await db.all('tx')).some((t) => t.categoryId === id && !t.deletedAt);
          if (used) { toast('Tiene movimientos; no se puede borrar', 'warn'); return; }
          await db.del('cats', id);
          state.cats = state.cats.filter((c) => c.id !== id);
          paint();
          toast('Categoría borrada');
        }
        if (e.target.closest('[data-add]')) {
          addCategoryFlow(kind, () => { paint(); });
        }
      });
    }
  });
}

function addCategoryFlow(kind, done) {
  let picked = 'box';
  openSheet({
    title: 'Nueva categoría',
    body: `
      <div class="field" style="margin-top:0">
        <label class="field-label" for="nc-name">Nombre</label>
        <input class="input" id="nc-name" maxlength="24" placeholder="Ej. Café" />
      </div>
      <div class="field">
        <span class="field-label">Ícono</span>
        ${iconPicker(picked)}
      </div>
      <div style="height:10px"></div>
    `,
    foot: `<button class="btn btn-primary btn-block" data-save>Crear categoría</button>`,
    onMount(root, api) {
      root.addEventListener('click', (e) => {
        const em = e.target.closest('[data-em]');
        if (em) {
          picked = em.dataset.em;
          root.querySelectorAll('[data-em]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.em === picked)));
        }
      });
      root.querySelector('[data-save]').addEventListener('click', async () => {
        const name = root.querySelector('#nc-name').value.trim();
        if (!name) { toast('Ponle un nombre', 'warn'); return; }
        const palette = ['#FF7A6B','#F5C451','#46D68C','#7C9BFF','#C084FC','#F472B6','#38BDF8','#FB923C','#A3E635'];
        const c = {
          id: `c-${uid().slice(0, 8)}`,
          name,
          icon: picked,
          color: palette[state.cats.length % palette.length],
          kind,
          system: false,
          sort: 50,
          createdAt: Date.now()
        };
        await db.put('cats', c);
        state.cats.push(c);
        state.cats.sort((a, b) => (a.sort ?? 50) - (b.sort ?? 50));
        haptic(12);
        toast('Categoría creada');
        api.close();
        done?.();
      });
    }
  });
}

/* ---------- Cuentas ---------- */

export function openAccountsSheet() {
  openSheet({
    title: 'Cuentas',
    body: `<div class="settings-group">
      ${state.accounts.map((a) => `
        <div class="set-row">
          <span class="ic">${glyph(a.icon)}</span>
          <span class="grow"><span class="t">${esc(a.name)}</span></span>
          ${a.system ? '<span class="dim" style="font-size:10.5px">base</span>'
            : `<button class="icon-btn sm ghost" data-del="${esc(a.id)}">${icon('close')}</button>`}
        </div>`).join('')}
    </div>
    <p class="dim" style="font-size:11.5px;margin-top:10px;line-height:1.5">
      Las cuentas sirven para saber de dónde salió la plata: efectivo, banco, Zelle, Binance…
    </p>
    <div style="height:10px"></div>`,
    foot: `<button class="btn btn-block" data-add>${icon('plus')} Nueva cuenta</button>`,
    onMount(root, api) {
      root.addEventListener('click', async (e) => {
        const del = e.target.closest('[data-del]');
        if (del) {
          const id = del.dataset.del;
          const used = (await db.all('tx')).some((t) => t.accountId === id && !t.deletedAt);
          if (used) { toast('Tiene movimientos; no se puede borrar', 'warn'); return; }
          await db.del('accounts', id);
          state.accounts = state.accounts.filter((x) => x.id !== id);
          api.close();
          refresh();
        }
      });
      root.querySelector('[data-add]').addEventListener('click', () => {
        openSheet({
          title: 'Nueva cuenta',
          body: `<div class="field" style="margin-top:0">
            <label class="field-label" for="na-name">Nombre</label>
            <input class="input" id="na-name" maxlength="24" placeholder="Ej. Banco de Venezuela" />
          </div>
          <div class="field">
            <span class="field-label">Ícono</span>
            ${iconPicker('card')}
          </div>
          <div style="height:10px"></div>`,
          foot: `<button class="btn btn-primary btn-block" data-save>Crear cuenta</button>`,
          onMount(sheetRoot, sheetApi) {
            let picked = 'card';
            sheetRoot.addEventListener('click', (e) => {
              const em = e.target.closest('[data-em]');
              if (em) {
                picked = em.dataset.em;
                sheetRoot.querySelectorAll('[data-em]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.em === picked)));
              }
            });
            sheetRoot.querySelector('[data-save]').addEventListener('click', async () => {
              const name = sheetRoot.querySelector('#na-name').value.trim();
              if (!name) { toast('Ponle un nombre', 'warn'); return; }
              const acc = { id: `a-${uid().slice(0, 8)}`, name: name.slice(0, 24), icon: picked, system: false, createdAt: Date.now() };
              await db.put('accounts', acc);
              state.accounts.push(acc);
              sheetApi.close();
              api.close();
              refresh();
              toast('Cuenta creada');
            });
          }
        });
      });
    }
  });
}
