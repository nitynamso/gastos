/* Cliente de DeepSeek para el asistente.
 *
 * La clave NO viaja dentro del APK: la escribe el usuario en Ajustes y se
 * guarda en IndexedDB de ese teléfono. Se guarda aparte de los ajustes y se
 * excluye de los respaldos para que no se filtre en un JSON exportado.
 */

import { db } from './db.js';
import { blobToBase64 } from './ocr.js';
import { findRule, rulesForPrompt } from './learn.js';

const BASE = 'https://api.deepseek.com';

/** El modelo barato, que además entiende imágenes. */
export const AI_MODEL = 'deepseek-flash';

/** Dónde vive la clave dentro de `kv`. */
const KEY_NS = 'aiKey';

export async function getKey() {
  const raw = await db.getKV(KEY_NS, '');
  return typeof raw === 'string' ? raw : '';
}

export async function setKey(key) {
  const clean = String(key || '').trim();
  await db.setKV(KEY_NS, clean);
  return clean;
}

export async function clearKey() {
  await db.setKV(KEY_NS, '');
}

/** `sk-abcdef123456` -> `sk-…3456` (para poder mostrarla sin exponerla). */
export function maskKey(key) {
  const k = String(key || '').trim();
  if (!k) return '';
  if (k.length <= 8) return '••••';
  return `${k.slice(0, 3)}…${k.slice(-4)}`;
}

export async function isConfigured() {
  return !!(await getKey());
}

/**
 * Prueba que la clave sirve. Usa `/v1/models`, que no consume tokens.
 * @returns {Promise<{ok:boolean, status?:number, error?:string}>}
 */
export async function testConnection(key = null) {
  const apiKey = key ?? (await getKey());
  if (!apiKey) return { ok: false, error: 'sin clave' };

  try {
    const res = await fetch(`${BASE}/v1/models`, {
      headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' },
      cache: 'no-store'
    });

    if (res.ok) {
      const data = await res.json().catch(() => null);
      const models = Array.isArray(data?.data) ? data.data.map((m) => m?.id).filter(Boolean) : [];
      return { ok: true, status: res.status, models };
    }

    if (res.status === 401) return { ok: false, status: 401, error: 'la clave no es válida' };
    if (res.status === 402) return { ok: false, status: 402, error: 'saldo insuficiente en DeepSeek' };
    return { ok: false, status: res.status, error: `HTTP ${res.status}` };
  } catch (err) {
    return { ok: false, error: 'sin conexión' };
  }
}

/* ---------- Ordenar un recibo con el modelo ---------- */

/** Pasa la foto a JPEG chico, que es lo que entiende la visión y pesa menos. */
export async function toJpegBase64(blob, max = 1024) {
  if (!blob) return '';
  try {
    let source;
    try {
      source = await createImageBitmap(blob);
    } catch (_) {
      source = await new Promise((res, rej) => {
        const img = new Image();
        img.onload = () => res(img);
        img.onerror = rej;
        img.src = URL.createObjectURL(blob);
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
    canvas.getContext('2d').drawImage(source, 0, 0, w, h);

    const jpeg = await new Promise((res) => canvas.toBlob(res, 'image/jpeg', 0.82));
    return await blobToBase64(jpeg || blob);
  } catch (_) {
    // Si el canvas falla, se manda el original igual.
    return blobToBase64(blob);
  }
}

/**
 * Convierte lo que devuelve el modelo en movimientos usables.
 * Acá está el freno anti-invención: montos absurdos o sin respaldo se descartan.
 */
export function normalizeAiReceipt(data, { categories = [], currency = 'VES', rules = [] } = {}) {
  const ids = new Set(categories.map((c) => c.id));
  const fallback = ids.has('c-other') ? 'c-other' : (categories[0]?.id || 'c-other');

  // Si el modelo dice en qué moneda está el recibo, manda eso.
  const cur = data?.moneda === 'USD' || data?.moneda === 'VES' ? data.moneda : currency;

  const items = [];
  for (const raw of Array.isArray(data?.items) ? data.items : []) {
    const monto = Number(raw?.monto);
    if (!Number.isFinite(monto) || monto <= 0) continue;

    const amountCents = Math.round(monto * 100);

    // Lo aprendido manda sobre lo que diga el modelo.
    const rule = findRule(raw?.desc, rules);

    const modelCat = ids.has(String(raw?.categoria)) ? String(raw.categoria) : fallback;
    const catId = rule?.categoria && ids.has(String(rule.categoria)) ? String(rule.categoria) : modelCat;

    const modelKind = String(raw?.tipo || '').toLowerCase() === 'ingreso' ? 'income' : 'expense';
    const kind = rule?.tipo
      ? (String(rule.tipo).toLowerCase() === 'ingreso' ? 'income' : 'expense')
      : modelKind;

    const desc = String(raw?.desc || '').trim().slice(0, 80);
    const para = String((rule?.para || raw?.para) || '').trim().slice(0, 40);
    // "Cobro a Aurora" + para "aurora" ya lo dice: no se repite.
    const repeats = para && desc.toLowerCase().includes(para.toLowerCase());
    const suffix = para && para.toLowerCase() !== 'casa' && !repeats ? ` · ${para}` : '';

    items.push({
      amountCents,
      currency: cur,
      categoryId: catId,
      kind,
      note: `${desc}${suffix}`.trim() || 'Recibo',
      learned: !!rule
    });
  }

  // Sin ítems pero con total: vale como un solo movimiento.
  if (!items.length) {
    const total = Number(data?.total);
    if (Number.isFinite(total) && total > 0) {
      items.push({
        amountCents: Math.round(total * 100),
        currency: cur,
        categoryId: fallback,
        kind: 'expense',
        note: String(data?.comercio || 'Recibo').trim().slice(0, 80)
      });
    }
  }

  return {
    merchant: String(data?.comercio || '').trim().slice(0, 80),
    totalCents: Math.round(Number(data?.total) || 0) * 100 || 0,
    items
  };
}

/**
 * Una llamada al modelo que siempre devuelve JSON parseado o un error claro.
 * `content` puede ser un texto o el arreglo multimodal (texto + imagen).
 */
async function callModel(content, { maxTokens = 900 } = {}) {
  const key = await getKey();
  if (!key) return { ok: false, error: 'falta la clave' };

  const payloadContent = Array.isArray(content)
    ? content
    : [{ type: 'text', text: String(content) }];

  try {
    const res = await fetch(`${BASE}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
        Accept: 'application/json'
      },
      body: JSON.stringify({
        model: AI_MODEL,
        messages: [{ role: 'user', content: payloadContent }],
        response_format: { type: 'json_object' },
        temperature: 0,
        max_tokens: maxTokens
      })
    });

    if (res.status === 401) return { ok: false, error: 'la clave no es válida' };
    if (res.status === 402) return { ok: false, error: 'saldo insuficiente en DeepSeek' };
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };

    const payload = await res.json();
    const text = payload?.choices?.[0]?.message?.content;
    if (!text) return { ok: false, error: 'respuesta vacía' };

    let data;
    try {
      data = JSON.parse(text);
    } catch (_) {
      return { ok: false, error: 'el modelo no devolvió JSON' };
    }

    return { ok: true, data, usage: payload?.usage || null };
  } catch (_) {
    return { ok: false, error: 'sin conexión' };
  }
}

/**
 * Manda la foto (y el texto del OCR, si hay) al modelo y devuelve los
 * movimientos ya normalizados.
 */
export async function analyzeReceipt({ imageBase64 = '', ocrText = '', categories = [], currency = 'VES', rules = [] } = {}) {
  if (!(await getKey())) return { ok: false, error: 'falta la clave' };
  if (!imageBase64 && !ocrText) return { ok: false, error: 'no hay nada que analizar' };

  const catLines = categories.map((c) => `- ${c.id} = ${c.name} (${c.kind === 'income' ? 'ingreso' : 'gasto'})`).join('\n');
  const learned = rulesForPrompt(rules);

  const instruction = [
    'Sos un asistente que convierte un recibo o factura venezolana en movimientos de una app de gastos.',
    'Devolvé SOLO un objeto JSON, sin explicaciones, con esta forma:',
    '{"comercio": string, "total": number, "moneda": "VES"|"USD", "items": [{"desc": string, "monto": number, "categoria": string, "tipo": "gasto"|"ingreso", "para": string}]}',
    '',
    'Reglas:',
    '- "monto" es el precio del ítem en unidades de la moneda (1.234,56 -> 1234.56), NO en centavos.',
    '- "categoria" DEBE ser uno de estos ids, sin inventar otros:',
    catLines,
    '- Si un ítem no encaja en ninguna, usá "' + ((categories.find((c) => c.id === 'c-other')?.id) || 'c-other') + '".',
    '- "tipo" es "ingreso" solo si el recibo muestra un cobro o abono a favor; si no, "gasto".',
    '- "para" indica destino o persona si el texto lo sugiere ("casa", "personal", "aurora"...). Si no, "casa".',
    '- No inventes montos: usá solo los que aparecen en el recibo. Si no podés separar ítems, devolvé un único ítem con el total.',
    '- La suma de "items" debe dar el "total" del recibo.',
    `Moneda esperada: ${currency}.`,
    learned ? `\nYa corregido antes por el usuario (respetalo):\n${learned}` : ''
  ].join('\n');

  const content = [{ type: 'text', text: instruction }];
  if (ocrText) {
    content.push({ type: 'text', text: `Texto leído del recibo (puede tener errores):\n${String(ocrText).slice(0, 4000)}` });
  }
  if (imageBase64) {
    content.push({ type: 'image_url', image_url: { url: `data:image/jpeg;base64,${imageBase64}` } });
  }

  const res = await callModel(content);
  if (!res.ok) return res;

  const normalized = normalizeAiReceipt(res.data, { categories, currency, rules });
  if (!normalized.items.length) return { ok: false, error: 'no encontré montos en el recibo' };

  return { ok: true, data: normalized, raw: res.data, usage: res.usage };
}

/**
 * Fase 3: el usuario corrige con sus palabras y el modelo reescribe el JSON.
 * Se le pasa el JSON anterior (no la foto), así sale baratísimo.
 */
export async function refineReceipt({ raw, instruction, categories = [], currency = 'VES', rules = [] } = {}) {
  const said = String(instruction || '').trim();
  if (!said) return { ok: false, error: 'no dijiste nada' };
  if (!raw) return { ok: false, error: 'no hay movimientos que corregir' };
  if (!(await getKey())) return { ok: false, error: 'falta la clave' };

  const catLines = categories.map((c) => `- ${c.id} = ${c.name} (${c.kind === 'income' ? 'ingreso' : 'gasto'})`).join('\n');
  const learned = rulesForPrompt(rules);

  const text = [
    'Estos son los movimientos ya extraídos de un recibo, en JSON:',
    JSON.stringify(raw),
    '',
    `El usuario corrige: "${said.slice(0, 400)}"`,
    '',
    'Devolvé SOLO el JSON completo corregido, con la misma forma:',
    '{"comercio": string, "total": number, "moneda": "VES"|"USD", "items": [{"desc": string, "monto": number, "categoria": string, "tipo": "gasto"|"ingreso", "para": string}]}',
    'Reglas:',
    '- Mantené los ítems que el usuario no mencionó.',
    '- "categoria" DEBE ser uno de estos ids, sin inventar otros:',
    catLines,
    '- No cambies los montos salvo que el usuario lo pida explícitamente.',
    '- Si el usuario dice que algo es un ingreso, poné "tipo": "ingreso".',
    '- Si dice para quién es, cambialo en "para" ("casa" es el valor por defecto).',
    `Moneda actual: ${raw?.moneda || currency}.`,
    learned ? `\nYa corregido antes por el usuario (respetalo):\n${learned}` : ''
  ].join('\n');

  const res = await callModel(text);
  if (!res.ok) return res;

  const normalized = normalizeAiReceipt(res.data, { categories, currency, rules });
  if (!normalized.items.length) return { ok: false, error: 'no quedó ningún movimiento' };

  return { ok: true, data: normalized, raw: res.data, usage: res.usage };
}
