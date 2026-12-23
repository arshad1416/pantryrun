/**
 * How a list line's amount reads next to its name: "Milk · 2 L",
 * "Eggs · 12". One of something with no size needs no amount at all.
 */

import { formatAmount } from './addItemDetail';

/** Units that only count things; the number says it all. */
const COUNT_UNITS = new Set(['', 'pcs', 'pc', 'piece', 'pieces', 'each', 'ea', 'item', 'items']);

const PLURALS: Record<string, string> = {
  pack: 'packs',
  bag: 'bags',
  bottle: 'bottles',
  can: 'cans',
  jar: 'jars',
  box: 'boxes',
  bunch: 'bunches',
  loaf: 'loaves',
  head: 'heads',
  carton: 'cartons',
  tub: 'tubs',
  roll: 'rolls',
};

export function quantityLabel(quantity: number, unit: string | null | undefined): string {
  const u = (unit ?? '').trim();
  const amount = formatAmount(quantity);
  if (COUNT_UNITS.has(u.toLowerCase())) return quantity === 1 ? '' : amount;
  const plural = PLURALS[u.toLowerCase()];
  // The space never breaks, so "2 lb" stays on one line.
  return `${amount}\u00a0${quantity > 1 && plural ? plural : u}`;
}
