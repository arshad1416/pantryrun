/**
 * Pounds or kilograms for fresh food sold by weight (loose produce, meat).
 * Packaged food keeps the size printed on the pack, and amounts someone typed
 * or already saved are never converted.
 */

import { getSettings } from '../config/settings';
import type { CatalogItem } from '../data/groceryCatalog';
import type { WeightUnit } from '../types';

/** The unit this person buys fresh food in. Pounds until they say otherwise, like Canadian shelf tags. */
export function freshWeightUnit(): WeightUnit {
  try {
    return getSettings().weightUnit ?? 'lb';
  } catch {
    return 'lb'; // settings not loaded yet
  }
}

/** The amount of an item people usually buy at once. */
export function usualAmount(item: CatalogItem, weightUnit = freshWeightUnit()): { quantity: number; unit: string } {
  return item.byWeight
    ? { quantity: item.byWeight[weightUnit], unit: weightUnit }
    : { quantity: item.quantity, unit: item.unit };
}

/** Units to choose from, the person's own weight unit first, plus the item's if it isn't a common one. */
export function unitChoices(current: string, weightUnit = freshWeightUnit()): string[] {
  const weights = weightUnit === 'kg' ? ['kg', 'g', 'lb', 'oz'] : ['lb', 'oz', 'kg', 'g'];
  const units = ['pcs', ...weights, 'ml', 'L', 'tsp', 'tbsp', 'cup', 'bunch', 'bag', 'box', 'jar'];
  return units.includes(current) ? units : [current, ...units];
}
