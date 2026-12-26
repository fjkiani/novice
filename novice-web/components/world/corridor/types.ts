/**
 * corridor/types.ts — shared contracts for the /city corridor world.
 *
 * Mount pattern for child systems (Vehicles, Transit, Schools — see
 * build/corridor/INTEGRATION.md): render inside <CorridorWorld> as children
 * and read the live world state from CorridorContext instead of prop-drilling.
 */
import { createContext } from "react";
import type * as THREE from "three";
import type { ChunkFootprint, ChunkManifest, StairPoi } from "@/lib/geo";

/** Live player state, mutated every frame by the walk controller (and, while
 *  riding, by the Transit adapter — see CorridorWorld's TransitPlayerSync). */
export interface PlayerState {
  x: number;
  z: number;
  heading: number;
  /** street datum = 0; the subway ride moves this to TRACK_Y (-8) */
  y?: number;
}

/** Chunk streaming stats (also mirrored onto window.__noviceCityState). */
export interface ChunkStats {
  loaded: number;
  visible: number;
  desired: number;
}

/** Mount API for child systems: query the chunk grid around the player.
 *  queryFootprints/pointBlocked serve REAL per-building footprint AABBs baked
 *  by scripts/nyc_build/build_corridor.py (Vehicles' ChunkCollisionAPI). */
export interface ChunkGridApi {
  manifest: ChunkManifest | null;
  loadedIds: () => string[];
  chunkIdAt: (x: number, z: number) => string | null;
  isLoadedAt: (x: number, z: number) => boolean;
  stats: () => ChunkStats;
  queryFootprints: (minX: number, minZ: number, maxX: number, maxZ: number) => ChunkFootprint[];
  pointBlocked: (x: number, z: number, r: number) => boolean;
}

/** Composed walk intent (keys + joystick), ParkScene dx/dz convention:
 *  x = +1 right / -1 left, z = +1 back / -1 forward. Written by CityPlayer
 *  every frame; read by VehicleSystem while driving. */
export interface WalkInputRefValue {
  x: number;
  z: number;
}

/** Interact edge: walk controller sets interact = true on a press-E / tap edge;
 *  MissionLayer latches (consumes) it, TransitSystem edge-detects it. */
export interface InteractRefValue {
  interact: boolean;
}

export interface CorridorContextValue {
  childId: string;
  displayName: string;
  /** live player state — read-only for child systems */
  playerRef: React.MutableRefObject<PlayerState>;
  /** walk-intent vector from WASD + VirtualJoystick ({x, z}, screen-up = -z) */
  joyVecRef: React.MutableRefObject<{ x: number; z: number }>;
  /** composed walk input (keys + joystick) — VehicleSystem drives with this */
  inputRef: React.MutableRefObject<WalkInputRefValue>;
  /** press-E / tap edge for MissionLayer + TransitSystem */
  interactRef: React.MutableRefObject<InteractRefValue>;
  /** Object3D proxy the TransitSystem moves while riding; synced back into
   *  playerRef by CorridorWorld's TransitPlayerSync (two-way adapter) */
  transitProxyRef: React.MutableRefObject<THREE.Object3D>;
  /** populated once the manifest fetch resolves */
  manifest: ChunkManifest | null;
  /** chunk grid queries; stable identity across renders */
  chunkGrid: ChunkGridApi;
  /** real subway stair anchors (i9wp-a4ja) for the Transit system */
  stairs: StairPoi[];
}

export const CorridorContext = createContext<CorridorContextValue | null>(null);

/** window seam shapes (documented in INTEGRATION.md; e2e probes these) */
export interface NoviceCityState {
  route: "/city";
  ready: boolean;
  player: PlayerState;
  spawn: { x: number; z: number };
  chunks: ChunkStats;
  stats: { buildings: number; triangles: number; chunkCount: number } | null;
}
