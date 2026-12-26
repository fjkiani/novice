/**
 * ChunkStream.tsx — distance-based chunk loading/unloading for /city.
 *
 * Draw-call contract: ONE merged BufferGeometry + ONE shared material per
 * ~300 m chunk => 1 draw call per visible chunk. Frustum culling is three.js
 * per-mesh culling against each chunk's baked bounding sphere (geometry-
 * accurate AABBs come from the build script). Load radius 480 m, unload 560 m
 * (hysteresis), hard LRU cap MAX_LOADED meshes — with 56 chunks on disk,
 * street-level play sees a double-digit chunk count, far under the 180 gate.
 *
 * Loads are capped (MAX_IN_FLIGHT) and fetched from committed files under
 * /geodata/corridor/ — never from Socrata.
 */
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { useFrame, useThree } from "@react-three/fiber";
import { distToAabb, fetchMergedChunk, type ChunkFootprint, type ChunkManifest, type ChunkMeta } from "@/lib/geo";

const LOAD_RADIUS_M = 480;
const UNLOAD_RADIUS_M = 560;
const MAX_LOADED = 30;
const MAX_IN_FLIGHT = 2;
const RETICK_S = 0.25;

export interface ChunkStreamHandle {
  loadedIds: () => string[];
  isLoadedAt: (x: number, z: number) => boolean;
  chunkIdAt: (x: number, z: number) => string | null;
  stats: () => { loaded: number; visible: number; desired: number };
  /** building footprint AABBs overlapping the query box (real collision data) */
  queryFootprints: (minX: number, minZ: number, maxX: number, maxZ: number) => ChunkFootprint[];
  /** does a circle at (x, z) radius r hit a building footprint? */
  pointBlocked: (x: number, z: number, r: number) => boolean;
}

interface LoadedChunk {
  meta: ChunkMeta;
  mesh: THREE.Mesh;
  lastUsed: number;
}

export function ChunkStream({
  manifest,
  playerRef,
  onHandle,
  onStats,
}: {
  manifest: ChunkManifest;
  playerRef: React.MutableRefObject<{ x: number; z: number }>;
  onHandle?: (h: ChunkStreamHandle) => void;
  onStats?: (s: { loaded: number; visible: number; desired: number }) => void;
}) {
  const group = useRef<THREE.Group>(null);
  const loaded = useRef(new Map<string, LoadedChunk>());
  /** footprint AABBs per chunk id — kept even after mesh eviction (tiny, and
   *  the Vehicles collision query must not depend on LRU state) */
  const boxesByChunk = useRef(new Map<string, ChunkFootprint[]>());
  const inFlight = useRef(new Set<string>());
  const clockT = useRef(0);
  const statsRef = useRef({ loaded: 0, visible: 0, desired: 0 });
  const { camera } = useThree();

  // ONE shared material for every chunk (draw-call contract): vertex colors
  // carry the per-building palette baked by the build script.
  const material = useMemo(
    () => new THREE.MeshLambertMaterial({ vertexColors: true }),
    [],
  );
  const frustum = useMemo(() => new THREE.Frustum(), []);
  const projScreenMatrix = useMemo(() => new THREE.Matrix4(), []);

  useEffect(() => {
    if (onHandle) {
      onHandle({
        loadedIds: () => [...loaded.current.keys()],
        isLoadedAt: (x, z) => {
          const size = manifest.chunkSizeM;
          const cx = Math.floor(x / size);
          const cz = Math.floor(z / size);
          return loaded.current.has(`chunk_${cx < 0 ? "m" : "p"}${Math.abs(cx)}_${cz < 0 ? "m" : "p"}${Math.abs(cz)}`);
        },
        chunkIdAt: (x, z) => {
          const size = manifest.chunkSizeM;
          const cx = Math.floor(x / size);
          const cz = Math.floor(z / size);
          const id = `chunk_${cx < 0 ? "m" : "p"}${Math.abs(cx)}_${cz < 0 ? "m" : "p"}${Math.abs(cz)}`;
          return manifest.chunks.some((c) => c.id === id) ? id : null;
        },
        stats: () => ({ ...statsRef.current }),
        queryFootprints: (minX, minZ, maxX, maxZ) => {
          const out: ChunkFootprint[] = [];
          for (const boxes of boxesByChunk.current.values()) {
            for (const f of boxes) {
              if (maxX <= f.x0 || minX >= f.x1 || maxZ <= f.z0 || minZ >= f.z1) continue;
              out.push(f);
            }
          }
          return out;
        },
        pointBlocked: (x, z, r) => {
          for (const boxes of boxesByChunk.current.values()) {
            for (const f of boxes) {
              if (x + r <= f.x0 || x - r >= f.x1 || z + r <= f.z0 || z - r >= f.z1) continue;
              return true;
            }
          }
          return false;
        },
      });
    }
    return () => {
      // full dispose on unmount (SceneCanvas also sweeps, but be explicit)
      for (const lc of loaded.current.values()) {
        lc.mesh.geometry.dispose();
      }
      loaded.current.clear();
    };
  }, [manifest, onHandle]);

  useFrame((_, dt) => {
    clockT.current += dt;
    if (clockT.current < RETICK_S) return;
    clockT.current = 0;

    const p = playerRef.current;
    const g = group.current;
    if (!g) return;

    // 1) classify: desired (near) vs far
    const desired: Array<{ meta: ChunkMeta; dist: number }> = [];
    for (const meta of manifest.chunks) {
      const dist = distToAabb(p.x, p.z, meta.aabb);
      if (dist <= LOAD_RADIUS_M) desired.push({ meta, dist });
    }
    desired.sort((a, b) => a.dist - b.dist);

    // 2) touch loaded chunks inside the radius; evict far/oldest beyond LRU cap
    const now = performance.now();
    const desiredIds = new Set(desired.map((d) => d.meta.id));
    for (const [id, lc] of loaded.current) {
      const dist = distToAabb(p.x, p.z, lc.meta.aabb);
      if (dist > UNLOAD_RADIUS_M || (!desiredIds.has(id) && loaded.current.size > MAX_LOADED)) {
        g.remove(lc.mesh);
        lc.mesh.geometry.dispose();
        loaded.current.delete(id);
      } else {
        lc.lastUsed = now;
      }
    }

    // 3) LRU hard cap (nearest stay, farthest go)
    if (loaded.current.size > MAX_LOADED) {
      const entries = [...loaded.current.entries()]
        .sort((a, b) => a[1].lastUsed - b[1].lastUsed);
      for (let i = 0; i < entries.length - MAX_LOADED; i++) {
        const [id, lc] = entries[i]!;
        g.remove(lc.mesh);
        lc.mesh.geometry.dispose();
        loaded.current.delete(id);
      }
    }

    // 4) start a bounded number of loads, nearest-first
    let budget = MAX_IN_FLIGHT - inFlight.current.size;
    for (const d of desired) {
      if (budget <= 0) break;
      if (loaded.current.has(d.meta.id) || inFlight.current.has(d.meta.id)) continue;
      inFlight.current.add(d.meta.id);
      budget--;
      void fetchMergedChunk(d.meta.file)
        .then(({ geometry, boxes }) => {
          const mesh = new THREE.Mesh(geometry, material);
          mesh.name = d.meta.id;
          if (group.current) group.current.add(mesh);
          loaded.current.set(d.meta.id, { meta: d.meta, mesh, lastUsed: now });
          boxesByChunk.current.set(d.meta.id, boxes);
        })
        .catch(() => {
          // honest state: a missing chunk file just stays missing
        })
        .finally(() => {
          inFlight.current.delete(d.meta.id);
        });
    }

    // 5) frustum-visible count (camera-facing chunk AABB spheres), for the seam
    projScreenMatrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(projScreenMatrix);
    let visible = 0;
    for (const lc of loaded.current.values()) {
      const bs = lc.mesh.geometry.boundingSphere;
      if (bs && frustum.intersectsSphere(bs)) visible++;
    }
    statsRef.current = { loaded: loaded.current.size, visible, desired: desired.length };
    onStats?.(statsRef.current);
  });

  return <group ref={group} />;
}
