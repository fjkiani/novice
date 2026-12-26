/**
 * geo.ts — corridor geodata types, ENU projection and chunk decoding.
 *
 * Owns the same frame the offline build script (scripts/nyc_build/build_corridor.py)
 * bakes into public/geodata/corridor/: a local ENU meter frame anchored at
 * Bryant Park, x = east+, z = SOUTH+ (north = -z, matching __noviceWalkerPos
 * in e2e/walk.ts where "w" walks north), y = up from the local street datum.
 *
 * Data provenance — the game NEVER calls Socrata/MTA at runtime; everything is
 * served from the committed files under /geodata/corridor/:
 *   buildings  NYC Open Data 5zhs-2jue (footprints incl. height_roof, FT)
 *   parks      NYC Open Data enfh-gkve (park polygons)
 *   stairs     NYC Open Data i9wp-a4ja (subway entrances, data.ny.gov)
 */
import * as THREE from "three";

/** ENU anchor (locked by Phase 5A SYNTHESIS): Bryant Park. */
export const CORRIDOR_ANCHOR = { lat: 40.7536, lon: -73.9832, name: "Bryant Park" } as const;

/** WGS84 meridian scale — same series as the build script (sub-mm agreement). */
export function metersPerDegree(lat0Deg: number): { mPerDegLat: number; mPerDegLon: number } {
  const lat = (lat0Deg * Math.PI) / 180;
  const mPerDegLat =
    111132.954 - 559.822 * Math.cos(2 * lat) + 1.175 * Math.cos(4 * lat);
  const mPerDegLon = ((Math.PI / 180) * 6378137.0 * (0.995 + 0.003352 * Math.cos(lat) ** 2));
  return { mPerDegLat, mPerDegLon };
}

/** Project WGS84 (lat, lon) -> local ENU meters. Uses the manifest coefficients. */
export function makeToEnu(
  mPerDegLat: number,
  mPerDegLon: number,
  anchorLat = CORRIDOR_ANCHOR.lat,
  anchorLon = CORRIDOR_ANCHOR.lon,
): (lat: number, lon: number) => { x: number; z: number } {
  return (lat, lon) => ({
    x: (lon - anchorLon) * mPerDegLon,
    z: -(lat - anchorLat) * mPerDegLat,
  });
}

export interface ChunkMeta {
  id: string;
  cx: number;
  cz: number;
  /** [minX, minZ, maxX, maxZ] in ENU meters */
  aabb: [number, number, number, number];
  tris: number;
  file: string;
}

export interface StairPoi {
  x: number;
  z: number;
  stop_name: string | null;
  gtfs_stop_id: string | null;
  entrance_type: string | null;
  daytime_routes: string | null;
}

export interface ChunkManifest {
  version: number;
  generatedAtUtc: string;
  anchor: { lat: number; lon: number; name: string };
  mPerDegLat: number;
  mPerDegLon: number;
  chunkSizeM: number;
  axes: { x: string; z: string; y: string };
  spawn: { x: number; z: number; heading: number };
  stats: {
    buildings: number;
    heightRoofFallbacks: number;
    skippedFeatures: number;
    chunks: number;
    triangles: number;
    parkTriangles: number;
    spineTriangles: number;
    stairs: number;
    perFileFeatures: Record<string, number>;
  };
  stationAnchors: Record<string, [number, number] | null>;
  parksFile: string;
  spineFile: string;
  stairsFile: string;
  sources: Record<string, string>;
  attribution: string;
  chunks: ChunkMeta[];
}

export const GEODATA_BASE = "/geodata/corridor";

export async function fetchManifest(base = GEODATA_BASE): Promise<ChunkManifest> {
  const res = await fetch(`${base}/manifest.json`);
  if (!res.ok) throw new Error(`manifest.json HTTP ${res.status}`);
  return (await res.json()) as ChunkManifest;
}

function b64ToBytes(b64: string): Uint8Array {
  // browser-safe base64 (iPad Safari target — no Node Buffer)
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function b64ToF32(b64: string): Float32Array {
  const bytes = b64ToBytes(b64);
  return new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
}

function b64ToU32(b64: string): Uint32Array {
  const bytes = b64ToBytes(b64);
  return new Uint32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
}

/** Decode one merged-chunk payload into an indexed BufferGeometry (normals baked at build time). */
export function decodeMergedGeometry(
  payload: { position: string; normal: string; color: string; index: string },
): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(b64ToF32(payload.position), 3));
  g.setAttribute("normal", new THREE.BufferAttribute(b64ToF32(payload.normal), 3));
  g.setAttribute("color", new THREE.BufferAttribute(b64ToF32(payload.color), 3));
  g.setIndex(new THREE.BufferAttribute(b64ToU32(payload.index), 1));
  g.computeBoundingSphere();
  g.computeBoundingBox();
  return g;
}

export async function fetchMergedGeometry(file: string, base = GEODATA_BASE) {
  const res = await fetch(`${base}/${file}`);
  if (!res.ok) throw new Error(`${file} HTTP ${res.status}`);
  const payload = await res.json();
  return decodeMergedGeometry(payload);
}

/** Per-building footprint AABB in ENU meters — real collision data baked by the
 *  build script (boxes: [x0, z0, x1, z1] per building). */
export interface ChunkFootprint {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

/** Fetch one chunk's merged geometry AND its per-building footprint AABBs. */
export async function fetchMergedChunk(
  file: string,
  base = GEODATA_BASE,
): Promise<{ geometry: THREE.BufferGeometry; boxes: ChunkFootprint[] }> {
  const res = await fetch(`${base}/${file}`);
  if (!res.ok) throw new Error(`${file} HTTP ${res.status}`);
  const payload = await res.json();
  const boxes: ChunkFootprint[] = (payload.boxes ?? []).map(
    (b: [number, number, number, number]) => ({ x0: b[0], z0: b[1], x1: b[2], z1: b[3] }),
  );
  return { geometry: decodeMergedGeometry(payload), boxes };
}

/** Nearest point on a chunk AABB to (x, z) — for load/unload distance tests. */
export function distToAabb(
  x: number,
  z: number,
  aabb: [number, number, number, number],
): number {
  const dx = Math.max(aabb[0] - x, 0, x - aabb[2]);
  const dz = Math.max(aabb[1] - z, 0, z - aabb[3]);
  return Math.hypot(dx, dz);
}
