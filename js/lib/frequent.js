/* "Lo de siempre": detecta los movimientos que se repiten para repetirlos en
   un toque. Función pura: recibe la lista de transacciones y no toca el DOM. */

const DIACRITICS = /[\u0300-\u036f]/g;
const norm = (s) => String(s || '')
  .toLowerCase()
  .normalize('NFD')
  .replace(DIACRITICS, '')
  .replace(/\s+/g, ' ')
  .trim();

/**
 * Agrupa por categoría + nota ("pasaje", "café"…) y devuelve los que más se
 * repiten, con el monto más habitual de cada uno.
 *
 * @param {Array} list transacciones (de los últimos ~90 días)
 * @param {{kind?: 'expense'|'income', limit?: number, minCount?: number}} opts
 * @returns {Array<{key, categoryId, note, amountCents, currency, count, lastAt}>}
 */
export function computeFrequent(list, { kind = 'expense', limit = 5, minCount = 2 } = {}) {
  const groups = new Map();

  for (const t of list || []) {
    if (!t || t.deletedAt || t.kind !== kind) continue;

    // Sin nota se agrupa solo por categoría, que es lo que hace la mayoría.
    const key = `${t.categoryId}|${norm(t.note)}`;
    let g = groups.get(key);
    if (!g) {
      g = {
        key,
        categoryId: t.categoryId,
        note: (t.note || '').trim(),
        count: 0,
        amounts: new Map(),
        currencies: new Map(),
        lastAt: 0,
        lastAmount: 0
      };
      groups.set(key, g);
    }

    g.count++;
    const amount = Math.round(Number(t.amountOriginal) || 0);
    g.amounts.set(amount, (g.amounts.get(amount) || 0) + 1);

    const cur = t.currencyOriginal === 'USD' ? 'USD' : 'VES';
    g.currencies.set(cur, (g.currencies.get(cur) || 0) + 1);

    const at = Number(t.ts || t.createdAt || 0);
    if (at >= g.lastAt) {
      g.lastAt = at;
      g.lastAmount = amount;
    }
    if (!g.note && t.note) g.note = String(t.note).trim();
  }

  return [...groups.values()]
    .filter((g) => g.count >= minCount && g.lastAmount > 0)
    .map((g) => {
      // Monto más repetido; si hay empate, el último que usó.
      const max = Math.max(...g.amounts.values());
      const top = [...g.amounts.entries()].filter(([, n]) => n === max).map(([a]) => a);
      const amountCents = top.includes(g.lastAmount) ? g.lastAmount : top[0];

      let currency = 'VES';
      let best = -1;
      for (const [cur, n] of g.currencies) {
        if (n > best) { currency = cur; best = n; }
      }

      return {
        key: g.key,
        categoryId: g.categoryId,
        note: g.note,
        amountCents,
        currency,
        count: g.count,
        lastAt: g.lastAt
      };
    })
    .sort((a, b) => (b.count - a.count) || (b.lastAt - a.lastAt))
    .slice(0, limit);
}
