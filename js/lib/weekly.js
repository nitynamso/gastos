/* Resumen semanal: el texto del aviso del domingo.
   Función pura (sin DOM ni red): recibe las transacciones de la semana. */

import { fmtUsd, fmtVes } from './money.js';
import { startOfWeek } from './dates.js';

/**
 * @param {Array} list transacciones de la semana (o más: se filtra acá)
 * @param {{today: string, cats?: Array<{id:string,name:string}>}} opts
 * @returns {{title: string, text: string, ves: number, usd: number, count: number}|null}
 *          null cuando no hay nada que contar (mejor no avisar).
 */
export function weeklyMessage(list, { today, cats = [] } = {}) {
  if (!today) return null;

  const nameOf = (id) => (cats.find((c) => c.id === id)?.name) || 'Sin categoría';

  const start = startOfWeek(today);
  const week = (list || []).filter((t) => t && !t.deletedAt && t.day >= start && t.day <= today);
  if (!week.length) return null;

  const expenses = week.filter((t) => t.kind === 'expense');
  const incomes = week.filter((t) => t.kind === 'income');

  const ves = expenses.reduce((a, t) => a + (Number(t.amountVes) || 0), 0);
  const usd = expenses.reduce((a, t) => a + (Number(t.amountUsd) || 0), 0);
  const incomeVes = incomes.reduce((a, t) => a + (Number(t.amountVes) || 0), 0);

  // Categoría donde más se fue la plata.
  const byCat = new Map();
  for (const t of expenses) {
    byCat.set(t.categoryId, (byCat.get(t.categoryId) || 0) + (Number(t.amountVes) || 0));
  }
  const top = [...byCat.entries()].sort((a, b) => b[1] - a[1])[0];

  const title = 'Tu semana';

  if (!expenses.length) {
    const text = incomes.length
      ? `Sin gastos esta semana · entraron ${fmtVes(incomeVes, { decimals: 0 })} en ${incomes.length} ingreso${incomes.length === 1 ? '' : 's'}`
      : null;
    return text ? { title, text, ves: 0, usd: 0, count: 0 } : null;
  }

  const parts = [
    `Gastaste ${fmtVes(ves, { decimals: 0 })} (${fmtUsd(usd)}) en ${expenses.length} movimiento${expenses.length === 1 ? '' : 's'}`
  ];
  if (top) parts.push(`lo más: ${nameOf(top[0])}`);

  return {
    title,
    text: parts.join(' · '),
    ves,
    usd,
    count: expenses.length
  };
}
