/**
 * Driving radius — how far the person will drive for groceries.
 *
 * Stores carry no coordinates. The relay answers a postal area (FSA) from
 * the nearest scraped area and names it (`sourceFsa`), so distance is
 * measured between the two areas' centroids: an approximation ("about N
 * km"), never a street distance. Prices from an area beyond the radius are
 * left out; an unknown distance is kept.
 *
 * FSA centroids: fsa-centroids.json (same file as the relay's), built from
 * the GeoNames Canadian postal code dataset
 * (https://download.geonames.org/export/zip/CA.zip), licensed CC BY 4.0
 * (https://creativecommons.org/licenses/by/4.0/).
 */

import { getSettings } from '../config/settings';
import CENTROIDS from './fsa-centroids.json';

export const DRIVING_RADIUS_OPTIONS_KM = [5, 10, 25, 50] as const;
export const DEFAULT_DRIVING_RADIUS_KM = 25;

const centroids = CENTROIDS as unknown as Record<string, [number, number]>;

/** Straight-line km between two postal areas' centroids, or null if either is unknown. */
export function fsaDistanceKm(a: string | null | undefined, b: string | null | undefined): number | null {
  const p = a ? centroids[a.toUpperCase()] : undefined;
  const q = b ? centroids[b.toUpperCase()] : undefined;
  if (!p || !q) return null;
  const rad = Math.PI / 180;
  const dLat = (q[0] - p[0]) * rad;
  const dLng = (q[1] - p[1]) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(p[0] * rad) * Math.cos(q[0] * rad) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(h));
}

/** The person's driving radius from settings (default 25 km). */
export function drivingRadiusKm(): number {
  try {
    const r = getSettings().drivingRadiusKm;
    return typeof r === 'number' && Number.isFinite(r) && r > 0 ? r : DEFAULT_DRIVING_RADIUS_KM;
  } catch {
    return DEFAULT_DRIVING_RADIUS_KM;
  }
}
