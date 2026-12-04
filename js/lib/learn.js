/* Aprendizaje local.
 *
 * Cuando corregís una clasificación, se guarda como regla: la próxima vez que
 * aparezca esa palabra se aplica sola, sin llamar al modelo. Es lo que hace que
 * la app se vuelva más tuya con el uso (y más barata).
 */

import { db } from './db.js';

const KV_KEY = 'aiRules';
const LIMIT = 120;

const STOP = new Set([
  'de', 'la', 'el', 'los', 'las', 'un', 'una', 'unos', 'unas', 'con', 'del',
  'por', 'para', 'y', 'o', 'en', 'al', 'a', 'su', 'mi', 'que'
]);

/** Minúsculas y sin acentos, para comparar "Galleta" con "galleta". */
export function normalizeToken(text) {
  return String(text || '')
    .toUpperCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function tokensOf(text) {
  return normalizeToken(text).split(/[^a-z0-9ñ]+/).filter(Boolean);
}

/** La palabra que identifica el ítem: la primera con peso. */
export function keyOf(desc) {
  return tokensOf(desc).find((t) => t.length >= 3 && !STOP.has(t)) || '';
}

/** ¿Alguna regla habla de este ítem? Tolerante al plural (galleta/galletas). */
export function findRule(desc, rules) {
  if (!Array.isArray(rules) || !rules.length) return null;

  const tokens = tokensOf(desc);
  if (!tokens.length) return null;

  const matches = (token, key) => {
    if (token === key) return true;
    if (key.length < 4) return false; // claves cortas: solo exactas
    return token.startsWith(key) || key.startsWith(token);
  };

  return rules.find((r) => r && r.key && tokens.some((t) => matches(t, r.key))) || null;
}

/**
 * Compara el JSON antes y después de una corrección y saca las reglas.
 * Solo aprende de ítems que ya existían y cambiaron.
 */
export function learnFromDiff(before, after) {
  const prev = new Map();
  for (const it of before?.items || []) {
    const k = keyOf(it?.desc);
    if (k) prev.set(k, it);
  }

  const learned = [];
  for (const it of after?.items || []) {
    const key = keyOf(it?.desc);
    if (!key) continue;

    const old = prev.get(key);
    if (!old) continue;

    const changed = String(old.categoria || '') !== String(it.categoria || '')
      || (old.tipo || 'gasto') !== (it.tipo || 'gasto')
      || (old.para || 'casa') !== (it.para || 'casa');

    if (!changed) continue;

    learned.push({
      key,
      categoria: it.categoria,
      tipo: it.tipo || 'gasto',
      para: it.para || 'casa'
    });
  }
  return learned;
}

/** Une las reglas nuevas con las viejas, sin duplicar y con tope. */
export function mergeRules(existing, learned) {
  const map = new Map((Array.isArray(existing) ? existing : []).map((r) => [r.key, { ...r }]));

  for (const rule of learned || []) {
    if (!rule?.key) continue;
    const prev = map.get(rule.key);
    map.set(rule.key, { ...rule, hits: (prev?.hits || 0) + 1, updatedAt: Date.now() });
  }

  return [...map.values()]
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
    .slice(0, LIMIT);
}

/** Resumen corto para meter en el prompt y que el modelo no contradiga. */
export function rulesForPrompt(rules, limit = 8) {
  const list = (Array.isArray(rules) ? rules : []).slice(0, limit);
  if (!list.length) return '';
  return list
    .map((r) => `- "${r.key}": ${r.tipo === 'ingreso' ? 'ingreso' : 'gasto'} en ${r.categoria}${r.para && r.para !== 'casa' ? ` (para ${r.para})` : ''}`)
    .join('\n');
}

/* ---------- Persistencia (fuera de los ajustes, pero sí en el respaldo) ---------- */

export async function getRules() {
  const raw = await db.getKV(KV_KEY, []);
  return Array.isArray(raw) ? raw : [];
}

export async function saveRules(list) {
  const clean = (Array.isArray(list) ? list : []).slice(0, LIMIT);
  await db.setKV(KV_KEY, clean);
  return clean;
}

export async function clearRules() {
  await db.setKV(KV_KEY, []);
}
