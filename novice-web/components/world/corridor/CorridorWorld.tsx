"use client";
/**
 * CorridorWorld.tsx — /city: the chunk-streamed real Manhattan corridor.
 *
 * Mount point for the other Phase 5A systems (Vehicles, Transit, Schools):
 * render them as CHILDREN of <CorridorWorld> — they land inside the Canvas
 * (r3f v9 bridges React context into the canvas) and read the live world via
 * CorridorContext { playerRef, joyVecRef, manifest, chunkGrid, stairs }.
 * Full contract: build/corridor/INTEGRATION.md.
 *
 * Data: buildings 5zhs-2jue, parks enfh-gkve, subway entrances i9wp-a4ja —
 * NYC Open Data, saved by the audit stage and served from committed files
 * under /geodata/corridor/ (no runtime Socrata/MTA calls).
 * three.js WebGL2 only (iPad Safari target); single WebGL context via SceneCanvas.
 *
 * Seams (see INTEGRATION.md for shapes):
 *   __noviceCityState  — player + chunk-stream state (this file)
 *   __noviceWalkerPos  — walk position, same shape as /house (CityPlayer)
 *   __noviceDrawCalls  — per-route renderer stats (SceneCanvas DrawCallProbe)
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { SceneCanvas } from "@/components/SceneCanvas";
import { SkyDome } from "@/components/world/WorldKit";
import { VirtualJoystick } from "@/components/KidHud";
import { fetchManifest, type ChunkManifest, type StairPoi } from "@/lib/geo";
import { ChunkStream, type ChunkStreamHandle } from "./ChunkStream";
import { CityGround } from "./CityGround";
import { CityPlayer, CityChaseCam } from "./CityPlayer";
import {
  CorridorContext,
  type ChunkGridApi,
  type ChunkStats,
  type InteractRefValue,
  type NoviceCityState,
  type PlayerState,
  type WalkInputRefValue,
} from "./types";

const HUD_CHIP: React.CSSProperties = {
  background: "rgba(0,0,0,0.55)", color: "#fff", borderRadius: 10, padding: "6px 10px",
  fontSize: 13, fontFamily: "'Liberation Sans', Arimo, sans-serif",
};

function extentOf(manifest: ChunkManifest) {
  const xs = manifest.chunks.flatMap((c) => [c.aabb[0], c.aabb[2]]);
  const zs = manifest.chunks.flatMap((c) => [c.aabb[1], c.aabb[3]]);
  return { minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs) };
}

/** Publishes window.__noviceCityState (player every frame; chunk stats via callback). */
function CitySeams({
  playerRef, chunkStatsRef, ready, manifest,
}: {
  playerRef: React.MutableRefObject<PlayerState>;
  chunkStatsRef: React.MutableRefObject<ChunkStats>;
  ready: boolean;
  manifest: ChunkManifest | null;
}) {
  useFrame(() => {
    const w = window as unknown as Record<string, unknown>;
    const st: NoviceCityState = {
      route: "/city",
      ready,
      player: { ...playerRef.current },
      spawn: manifest ? { x: manifest.spawn.x, z: manifest.spawn.z } : { x: 0, z: 0 },
      chunks: { ...chunkStatsRef.current },
      stats: manifest
        ? { buildings: manifest.stats.buildings, triangles: manifest.stats.triangles, chunkCount: manifest.stats.chunks }
        : null,
    };
    w.__noviceCityState = st;
  });
  return null;
}

/**
 * TransitPlayerSync — two-way adapter between the corridor's plain playerRef
 * ({x,z,heading,y?}) and the Object3D proxy TransitSystem moves while riding:
 *  - street mode: proxy follows playerRef (walk controller owns the position)
 *  - riding (transit mode !== "street"): playerRef follows the proxy, so chunk
 *    streaming, the avatar and every seam track the train/bus ride — including
 *    the underground y (TRACK_Y = -8).
 * Mounted BEFORE the child systems so a street-mode proxy is fresh each frame.
 */
function TransitPlayerSync({
  playerRef,
  transitProxyRef,
}: {
  playerRef: React.MutableRefObject<PlayerState>;
  transitProxyRef: React.MutableRefObject<THREE.Object3D>;
}) {
  useFrame(() => {
    const t = (window as unknown as { __noviceTransitState?: { mode?: string } }).__noviceTransitState;
    const riding = !!t && t.mode !== "street";
    if (riding) {
      const pos = transitProxyRef.current.position;
      playerRef.current.x = pos.x;
      playerRef.current.z = pos.z;
      playerRef.current.y = pos.y;
    } else {
      const p = playerRef.current;
      transitProxyRef.current.position.set(p.x, p.y ?? 0, p.z);
    }
  });
  return <primitive object={transitProxyRef.current} />;
}

export interface CorridorWorldProps {
  childId: string;
  displayName: string;
  /** child systems (Vehicles / Transit / Schools) — rendered inside the Canvas */
  children?: React.ReactNode;
  /** DOM overlays (VehicleHud, TransitHud…) — rendered OUTSIDE the Canvas */
  hud?: React.ReactNode;
  /** optional external ref receiving the live player state every frame */
  playerRef?: React.MutableRefObject<PlayerState>;
  /** optional external ref receiving the chunk-grid query API */
  chunkGridRef?: React.MutableRefObject<ChunkGridApi | null>;
}

export function CorridorWorld({ childId, displayName, children, hud, playerRef: externalPlayerRef, chunkGridRef }: CorridorWorldProps) {
  const [manifest, setManifest] = useState<ChunkManifest | null>(null);
  const [manifestError, setManifestError] = useState<string | null>(null);
  const [stairs, setStairs] = useState<StairPoi[]>([]);
  const [creditsOpen, setCreditsOpen] = useState(false);

  const internalPlayerRef = useRef<PlayerState>({ x: 0, z: 0, heading: Math.PI });
  const playerRef = externalPlayerRef ?? internalPlayerRef;
  const joyVecRef = useRef({ x: 0, z: 0 });
  const inputRef = useRef<WalkInputRefValue>({ x: 0, z: 0 });
  const interactRef = useRef<InteractRefValue>({ interact: false });
  const transitProxyRef = useRef<THREE.Object3D>(new THREE.Object3D());
  const chunkStatsRef = useRef<ChunkStats>({ loaded: 0, visible: 0, desired: 0 });
  const streamHandle = useRef<ChunkStreamHandle | null>(null);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const m = await fetchManifest();
        if (!alive) return;
        setManifest(m);
        const res = await fetch(`/geodata/corridor/${m.stairsFile}`);
        if (res.ok) {
          const data = (await res.json()) as { stairs: StairPoi[] };
          if (alive) setStairs(data.stairs);
        }
      } catch (e) {
        if (alive) setManifestError(String((e as Error).message ?? e));
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  // stable chunk-grid API for mounted child systems (incl. the REAL
  // per-building footprint collision queries — Vehicles' ChunkCollisionAPI)
  const chunkGrid = useMemo<ChunkGridApi>(() => ({
    manifest: null as ChunkManifest | null,
    loadedIds: () => streamHandle.current?.loadedIds() ?? [],
    chunkIdAt: (x, z) => streamHandle.current?.chunkIdAt(x, z) ?? null,
    isLoadedAt: (x, z) => streamHandle.current?.isLoadedAt(x, z) ?? false,
    stats: () => streamHandle.current?.stats() ?? { ...chunkStatsRef.current },
    queryFootprints: (minX, minZ, maxX, maxZ) => streamHandle.current?.queryFootprints(minX, minZ, maxX, maxZ) ?? [],
    pointBlocked: (x, z, r) => streamHandle.current?.pointBlocked(x, z, r) ?? false,
  }), []);
  useEffect(() => {
    chunkGrid.manifest = manifest;
    if (chunkGridRef) chunkGridRef.current = chunkGrid;
  }, [chunkGrid, chunkGridRef, manifest]);

  const extent = useMemo(() => (manifest ? extentOf(manifest) : null), [manifest]);
  const status = manifestError
    ? `city data error: ${manifestError}`
    : manifest
      ? `Manhattan corridor — ${manifest.stats.buildings.toLocaleString()} real buildings, ${manifest.stats.chunks} chunks`
      : "loading city…";

  return (
    <CorridorContext.Provider
      value={{ childId, displayName, playerRef, joyVecRef, inputRef, interactRef, transitProxyRef, manifest, chunkGrid, stairs }}
    >
      <main style={{ width: "100vw", height: "100vh", position: "relative", overflow: "hidden" }}>
        <SceneCanvas route="/city" shadows={false} camera={{ position: [0, 3.8, 8], fov: 60 }} clearColor="#ffb06a">
          <fog attach="fog" args={["#e8a27e", 450, 950]} />
          <SkyDome />
          {/* warm late-afternoon light; NO shadow maps (draw-call budget) */}
          <hemisphereLight args={["#ffd9a0", "#56545a", 0.85]} />
          <directionalLight position={[-300, 400, -200]} intensity={1.1} color="#fff2d8" />

          {manifest && extent && (
            <>
              <CityGround extent={extent} />
              <ChunkStream
                manifest={manifest}
                playerRef={playerRef}
                onHandle={(h) => { streamHandle.current = h; }}
                onStats={(s) => { chunkStatsRef.current = s; }}
              />
              <CityPlayer
                playerRef={playerRef}
                joyVecRef={joyVecRef}
                inputRef={inputRef}
                interactRef={interactRef}
                spawn={manifest.spawn}
                displayName={displayName}
              />
              <CityChaseCam playerRef={playerRef} />
              <TransitPlayerSync playerRef={playerRef} transitProxyRef={transitProxyRef} />
            </>
          )}

          <CitySeams playerRef={playerRef} chunkStatsRef={chunkStatsRef} ready={!!manifest} manifest={manifest} />
          {/* mounted child systems (Vehicles / Transit / Schools) land here */}
          {children}
        </SceneCanvas>

        {/* ---- HUD layer ---- */}
        <div style={{ ...HUD_CHIP, position: "absolute", top: 12, left: 12, zIndex: 20, maxWidth: "60vw" }}>
          {status}
        </div>
        <button
          data-testid="city-credits"
          onClick={() => setCreditsOpen((v) => !v)}
          style={{ ...HUD_CHIP, position: "absolute", top: 12, right: 12, zIndex: 20, cursor: "pointer", border: "1px solid rgba(255,255,255,0.4)" }}
        >
          About &amp; credits
        </button>
        {creditsOpen && (
          <div data-testid="city-credits-panel" style={{ ...HUD_CHIP, position: "absolute", top: 48, right: 12, zIndex: 20, maxWidth: 340, lineHeight: 1.45 }}>
            Built from real NYC Open Data, saved by the Novice audit stage:
            <br />• Building footprints &amp; heights — 5zhs-2jue
            <br />• Park polygons — enfh-gkve
            <br />• Subway entrances &amp; stairs — i9wp-a4ja
            <br />© NYC Open Data (terms: nyc.gov/data). The game reads committed
            files only — no live Socrata/MTA calls.
          </div>
        )}
        {/* DOM overlays from the child systems (VehicleHud, TransitHud) */}
        {hud}
        <VirtualJoystick vecRef={joyVecRef} />
      </main>
    </CorridorContext.Provider>
  );
}
