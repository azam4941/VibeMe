/**
 * Distance helpers for "people near you first".
 *
 * Positions are stored rounded to 2 decimals (about 1 km) and other people only ever see a distance RING
 * ("Within 10 km"), never coordinates or a precise distance. That keeps nearby ordering useful while making it
 * much harder to work out where someone is.
 */

/** Upper bound of each ring, in km. Anything farther is the last ring ("Over 500 km"). */
export const RING_KM = [5, 10, 25, 50, 100, 250, 500] as const;
/** Ring index for "we do not know": sorted after every known ring. */
export const UNKNOWN_RING = RING_KM.length + 1;
const FAR_RING = RING_KM.length;

const toRad = (deg: number) => (deg * Math.PI) / 180;

/** Great-circle distance in km (haversine). */
export function distanceKm(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const R = 6371;
  const dLat = toRad(bLat - aLat);
  const dLng = toRad(bLng - aLng);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export const hasGeo = (u: { geoLat?: number | null; geoLng?: number | null } | null | undefined): u is { geoLat: number; geoLng: number } =>
  !!u && typeof u.geoLat === 'number' && typeof u.geoLng === 'number' && Number.isFinite(u.geoLat) && Number.isFinite(u.geoLng);

/** Which ring a distance falls in: 0 = within the first ring ... RING_KM.length = beyond the last. */
export function ringForKm(km: number): number {
  const i = RING_KM.findIndex((limit) => km <= limit);
  return i === -1 ? FAR_RING : i;
}

/** Ring between two people, or UNKNOWN_RING when either has not shared a position. */
export function ringBetween(a: { geoLat?: number | null; geoLng?: number | null }, b: { geoLat?: number | null; geoLng?: number | null }): number {
  if (!hasGeo(a) || !hasGeo(b)) return UNKNOWN_RING;
  return ringForKm(distanceKm(a.geoLat, a.geoLng, b.geoLat, b.geoLng));
}

/** The text other people see for a ring, or null when the distance is unknown. */
export function ringLabel(ring: number): string | null {
  if (ring === UNKNOWN_RING) return null;
  if (ring >= FAR_RING) return `Over ${RING_KM[RING_KM.length - 1]} km`;
  return `Within ${RING_KM[ring]} km`;
}

/** Rounds a coordinate to 2 decimals (about 1 km) so exact positions are never stored. */
export const roundCoord = (n: number): number => Math.round(n * 100) / 100;
