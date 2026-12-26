"use client";
/**
 * geo.ts — local ENU projection for the city-missions system (Schools child).
 *
 * Implemented LOCALLY on purpose: the Corridor child owns lib/geo.ts, and this
 * module must not depend on it. Same locked formula as SYNTHESIS.md:
 *   origin = Bryant Park (40.7536, -73.9832)
 *   east  x = (lon - lon0) * cos(lat0) * R
 *   north y = (lat - lat0) * R
 * World mapping follows the repo walk convention (e2e/walk.ts: "w = z-"):
 *   world.x = ENU east, world.z = -ENU north  (so -z is uptown/north).
 * Every anchor coordinate shipped in public/geodata/city_missions/
 * city_missions_data.json was produced with exactly this function.
 */
export const ENU_ORIGIN = { lat: 40.7536, lon: -73.9832 } as const; // Bryant Park
const EARTH_R_M = 6_371_000;

export interface EnuXZ { x: number; z: number }

export function latLonToENU(lat: number, lon: number): EnuXZ {
  const lat0 = (ENU_ORIGIN.lat * Math.PI) / 180;
  const lon0 = (ENU_ORIGIN.lon * Math.PI) / 180;
  const la = (lat * Math.PI) / 180;
  const lo = (lon * Math.PI) / 180;
  return {
    x: (lo - lon0) * Math.cos(lat0) * EARTH_R_M,
    z: -(la - lat0) * EARTH_R_M,
  };
}

/** Metres between two world (x, z) points on the corridor plane. */
export function distXZ(a: EnuXZ, b: EnuXZ): number {
  return Math.hypot(a.x - b.x, a.z - b.z);
}
