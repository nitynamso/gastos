/* Entrada rápida por texto.
 *
 *   "35k mercado ayer"     -> Bs 35.000 · Mercado · ayer
 *   "20$ cena"             -> $ 20 · Comida
 *   "1,5m alquiler"        -> Bs 1.500.000 · Casa
 *   "50 usd freelance"     -> $ 50 · Freelance · ingreso
 *
 * Sin red y sin dependencias: solo reglas. Todo lo que no se reconoce queda
 * como nota, así el usuario nunca pierde lo que escribió.
 */

import { parseAmountToCents } from './money.js';
import { todayKey, addDays, weekdayOf } from './dates.js';

const DIACRITICS = /[\u0300-\u036f]/g;
const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(DIACRITICS, '');

/* ---------- Vocabulario ---------- */

const KIND_INCOME = /\b(ingreso|ingresos|cobre|cobré|me pagaron|sueldo|salario|venta|remesa|bono)\b/;
const KIND_EXPENSE = /\b(gasto|gastos|gaste|gasté|pague|pagué|compre|compré)\b/;

const USD_SYMBOL = '$';
const USD_WORDS = /\b(usd|dolares|dolares|dolar|verdes|divisas)\b/;
const VES_WORDS = /\b(bs|bolivares|bolivar|ves|bss|bolos)\b/;

/** Palabras que acompañan al número y multiplican. */
const MULTIPLIERS = [
  ['mil', 1_000],
  ['k', 1_000],
  ['millon', 1_000_000],
  ['millones', 1_000_000],
  ['mn', 1_000_000],
  ['mm', 1_000_000],
  ['m', 1_000_000],
  ['palo', 1_000_000],
  ['palos', 1_000_000]
];

/** Cómo se dice cada categoría en la calle. */
const CATEGORY_HINTS = {
  'c-food': ['comida', 'almuerzo', 'desayuno', 'cena', 'restaurante', 'empanada', 'arepa', 'hamburguesa', 'pizza', 'perro', 'cafe'],
  'c-market': ['mercado', 'supermercado', 'abastos', 'bodega', 'despensa', 'viveres', 'compras'],
  'c-delivery': ['delivery', 'rappi', 'pedidosya', 'domicilio', 'envio'],
  'c-transport': ['transporte', 'taxi', 'pasaje', 'metro', 'bus', 'camioneta', 'uber', 'moto', 'estacionamiento'],
  'c-gas': ['gasolina', 'combustible', 'tanque', 'gnv', 'bomba'],
  'c-services': ['servicios', 'luz', 'agua', 'internet', 'telefono', 'corpoelec', 'cantv', 'aseo', 'recarga'],
  'c-health': ['salud', 'farmacia', 'medicina', 'medico', 'consulta', 'dentista', 'laboratorio'],
  'c-fun': ['salidas', 'cine', 'fiesta', 'cerveza', 'trago', 'discoteca', 'concierto'],
  'c-cravings': ['antojos', 'helado', 'dulce', 'chocolate', 'snack', 'refresco'],
  'c-subs': ['suscripcion', 'netflix', 'spotify', 'youtube', 'mensualidad', 'plan'],
  'c-home': ['casa', 'alquiler', 'condominio', 'limpieza', 'muebles', 'hogar'],
  'i-salary': ['sueldo', 'salario', 'nomina', 'quincena'],
  'i-free': ['freelance', 'proyecto', 'honorarios', 'consultoria'],
  'i-sale': ['venta', 'vendí', 'vendi'],
  'i-remit': ['remesa', 'western', 'zinli'],
  'i-gift': ['regalo', 'obsequio']
};

const MONTHS = {
  ene: 1, feb: 2, mar: 3, abr: 4, may: 5, jun: 6,
  jul: 7, ago: 8, sep: 9, set: 9, oct: 10, nov: 11, dic: 12
};

/* ---------- Utilidades ---------- */

/** "1.234" es mil doscientos treinta y cuatro, no 1,234. */
function numberFromToken(raw) {
  if (/^\d{1,3}(\.\d{3})+$/.test(raw)) return Number(raw.replace(/\./g, ''));
  return null;
}

function multiplierOf(suffix) {
  if (!suffix) return 1;
  const s = norm(suffix);
  const hit = MULTIPLIERS.find(([w]) => w === s);
  return hit ? hit[1] : 1;
}

function toDateKey(y, m, d) {
  const mm = String(m).padStart(2, '0');
  const dd = String(d).padStart(2, '0');
  const day = Number(d);
  const month = Number(m);
  if (!(day >= 1 && day <= 31 && month >= 1 && month <= 12)) return null;
  return `${y}-${mm}-${dd}`;
}

/* ---------- El parser ---------- */

/**
 * @param {string} raw texto escrito por el usuario
 * @param {{today?: string, cats?: Array<{id:string,name:string}>}} opts
 * @returns {{amountCents:number, currency:'VES'|'USD'|null, day:string|null,
 *            categoryId:string|null, kind:'expense'|'income'|null, note:string}}
 */
export function parseQuickEntry(raw, { today = todayKey(), cats = [] } = {}) {
  const out = {
    amountCents: 0,
    currency: null,
    day: null,
    categoryId: null,
    kind: null,
    note: ''
  };
  if (!raw || !String(raw).trim()) return out;

  let rest = String(raw);
  const take = (regex, flags = 'i') => {
    const m = rest.match(new RegExp(regex.source, flags));
    if (!m) return null;
    rest = rest.replace(m[0], ' ');
    return m;
  };

  const original = String(raw);

  /* 1. Tipo (solo si lo dice explícitamente) */
  if (take(KIND_INCOME)) out.kind = 'income';
  else if (take(KIND_EXPENSE)) out.kind = 'expense';

  /* 2. Fecha — antes que el monto, para que "3 dic" no se lea como 3 */
  const nrest = norm(rest);

  if (/\banteayer\b|\bantes de ayer\b/.test(nrest)) {
    out.day = addDays(today, -2);
    rest = rest.replace(/antes de ayer|anteayer/i, ' ');
  } else if (/\bayer\b/.test(nrest)) {
    out.day = addDays(today, -1);
    rest = rest.replace(/\bayer\b/i, ' ');
  } else if (/\bhoy\b/.test(nrest)) {
    out.day = today;
    rest = rest.replace(/\bhoy\b/i, ' ');
  } else {
    // "3 dic" / "3 de diciembre"
    const m = take(/\b(\d{1,2})\s*(?:de\s+)?(ene|feb|mar|abr|may|jun|jul|ago|sep|set|oct|nov|dic)[a-z]*\b/i);
    if (m) {
      const d = Number(m[1]);
      const mo = MONTHS[norm(m[2]).slice(0, 3)];
      const year = Number(today.slice(0, 4));
      let key = toDateKey(year, mo, d);
      if (key && key > today) key = toDateKey(year - 1, mo, d); // si aún no llega, fue el año pasado
      out.day = key;
    } else {
      // Nombre del día: el más reciente (incluye hoy)
      const names = [];
      for (let i = 0; i <= 6; i++) names.push([norm(weekdayOf(addDays(today, -i))), i]);
      const hit = names.find(([n]) => new RegExp(`\\b${n}\\b`).test(nrest));
      if (hit) {
        out.day = addDays(today, -hit[1]);
        rest = rest.replace(new RegExp(`\\b${hit[0]}\\b`, 'i'), ' ');
      }
    }
  }

  /* 3. Moneda */
  if (original.includes(USD_SYMBOL)) out.currency = 'USD';
  if (take(USD_WORDS)) out.currency = 'USD';
  if (take(VES_WORDS)) out.currency = 'VES';
  // "20$" deja el símbolo pegado al número: se limpia sin tocar el monto.
  rest = rest.replace(/\$/g, ' ');

  /* 4. Monto. El sufijo va anclado con \b para que "millones" no se lea como
     "mil" (y "m" no se coma el resto de la palabra). */
  const amt = take(/(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?)\s*(k|mil|millones|millon|mm|mn|m|palos|palo)?\b/);
  if (amt) {
    const token = amt[1];
    const mult = multiplierOf(amt[2]);
    const plain = numberFromToken(token);
    const cents = plain == null ? parseAmountToCents(token) : Math.round(plain * 100);
    if (cents > 0) out.amountCents = cents * mult;
  }

  /* 5. Categoría: se busca en el texto original (así "sueldo" sirve aunque la
     palabra ya se haya consumido al detectar el tipo), y luego se quita del
     resto para que no termine en la nota.
     Gana la que aparece primero: "taxi al trabajo" es transporte, no
     freelance, aunque "trabajo" sea más larga. */
  const haystack = norm(original);
  const safe = (w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  let best = null;

  const consider = (catId, word) => {
    const m = new RegExp(`\\b${safe(word)}\\b`).exec(haystack);
    if (!m) return;
    const cand = { catId, word, at: m.index, len: word.length };
    if (!best || cand.at < best.at || (cand.at === best.at && cand.len > best.len)) best = cand;
  };

  for (const [catId, words] of Object.entries(CATEGORY_HINTS)) {
    for (const w of words) consider(catId, w);
  }
  // Nombres propios de las categorías del usuario (las que se creó él).
  if (!best) {
    for (const c of cats) {
      const name = norm(c.name);
      if (name) consider(c.id, name);
    }
  }

  if (best) {
    out.categoryId = best.catId;
    rest = rest.replace(new RegExp(`\\b${safe(best.word)}\\b`, 'i'), ' ');
  }

  /* 6. Lo que sobra es la nota */
  out.note = rest.replace(/\s+/g, ' ').trim().slice(0, 120);
  return out;
}

/* ---------- Varios movimientos en una línea ---------- */

/**
 * Parte el texto en movimientos. La coma separa, salvo que esté entre dos
 * dígitos: así "1,5k" sigue siendo un decimal y "aurora, 30$" son dos.
 */
export function splitEntries(text) {
  return String(text || '')
    .split(/[;\n]+|(?<!\d),(?!\d)/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Parsea "25.5$ aurora, 30$ comida" en dos movimientos.
 * @returns {{entries: Array, leftovers: string[]}} leftovers son los trozos
 *          que no tenían monto, para avisar en vez de perderlos.
 */
export function parseQuickBatch(raw, opts = {}) {
  const entries = [];
  const leftovers = [];

  for (const part of splitEntries(raw)) {
    const e = parseQuickEntry(part, opts);
    if (e.amountCents > 0) entries.push({ ...e, text: part });
    else leftovers.push(part);
  }

  return { entries, leftovers };
}

/* ---------- Categorías por la inicial ---------- */

/** Última palabra del texto (solo letras, para autocompletar). */
export function lastWord(text) {
  const m = String(text || '').match(/([a-záéíóúñü]+)$/i);
  return m ? { word: m[1], at: m.index } : null;
}

/**
 * Categorías que empiezan con ese texto. Se excluyen k/m sueltas porque son
 * multiplicadores del monto ("25 m" son 25 millones, no Mercado).
 */
export function suggestCategories(token, cats = []) {
  const t = norm(token);
  if (!t) return [];
  if (/^(k|m|mm|mn|mil)$/.test(t)) return [];
  return cats.filter((c) => norm(c.name).startsWith(t));
}
