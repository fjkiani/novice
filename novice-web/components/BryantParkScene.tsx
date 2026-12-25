"use client";

/**
 * BryantParkScene.tsx — Phase 4B second 3D zone (/zone/bryant-park), reached
 * via the Washington Square subway portal. Same world kit (procedural textures,
 * merged buildings, instanced trees, single-WebGL-context SceneCanvas), own
 * boss set-piece + own turf flag (data-driven zone, the-lost-storm pattern).
 * Draw-call budget < 180 (gated in e2e): no taxi fleet, 5 buildings, 6 trees.
 *
 * Extraction credits (mechanics re-authored, licenses verified): same as
 * ParkScene.tsx — Toytown CC0 GLBs, midnight-grid MIT radar pattern.
 */
import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import * as THREE from "three";
import { useFrame } from "@react-three/fiber";
import { useGLTF } from "@react-three/drei";
import { SceneCanvas } from "./SceneCanvas";
import { MergedBlock } from "./world/MergedBlock";
import { AvatarFigure } from "./AvatarFigure";
import { MinimapRadar } from "./MinimapRadar";
import { TurfFlag } from "./TurfFlag";
import { playCoinChime, playMoveClack } from "@/lib/sfx";
import { SkyDome, SunsetLighting, Lamps, Skyline, SUNSET } from "./world/WorldKit";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { StoneChessTable, BossCorona, BossNameplate, ForkWraithRig } from "./world/ForkWraith";
import { SubwayStairs } from "./SubwayStairs";
import { KidHud, promptStyle, HUD_CHIP } from "./KidHud";
import { LightBeams, Pedestrians, type WalkerSpec, type BeamSpec } from "./world/LivingPark";
import { TRAP_MASTER_NPC } from "./bossNpc";
import {
  makeAsphaltTexture, makeConcreteTexture, makeGrassTexture,
} from "./world/proceduralTextures";

const BRYANT_TURF_ZONE_ID = process.env.NEXT_PUBLIC_BRYANT_TURF_ZONE_ID
  ?? "00000000-0000-4000-8000-000000000002";

const PARK_HALF = 14;
const WALK_SPEED = 4.2;
const SPAWN = { x: 0, z: 9 };          // steps from the subway stairs
// Phase 4C: the Bryant boss is The Trap Master (emerald/crimson rig variant);
// its table really requests botElo 900 from the maia2 worker (ChessHouseRoom).
const BOSS = TRAP_MASTER_NPC;
const FLAG_POS: [number, number, number] = [5.5, 0, -6];
// Phase 4C: stairs moved off the camera sightline (at [2.2, 11.5] the sign sat
// between the chase camera and the player and filled the bottom of the frame)
export const BRYANT_STAIRS_POS: [number, number, number] = [9, 0, 7];
const STAIRS_POS = BRYANT_STAIRS_POS;
const BEAMS: BeamSpec[] = [
  // boss beam sits just behind the rig so it reads as a pillar, not a tint
  { x: BOSS.x, z: BOSS.z - 1.1, color: "#ffcf3a", height: 18, radius: 0.5 },        // gold: boss
  { x: STAIRS_POS[0], z: STAIRS_POS[2], color: "#b06cff", height: 14, radius: 0.5 }, // purple: portal
];
const WALKERS: WalkerSpec[] = [
  { loop: [[-1.2, 11.5], [-1.2, -6.5]], speed: 1.1, offset: 0, shirt: "#e0574f", skin: "#8d5a3b" },
  { loop: [[1.2, -7.5], [1.2, 11.0]], speed: 1.25, offset: 6, shirt: "#4f8de0", skin: "#e8b48f" },
  { loop: [[-12.5, -11], [12.5, -11], [12.5, 12.5], [-12.5, 12.5]], speed: 1.4, offset: 10, shirt: "#f2c14e", skin: "#c99572" },
  { loop: [[12.5, 12.5], [12.5, -11], [-12.5, -11], [-12.5, 12.5]], speed: 1.2, offset: 30, shirt: "#7ccf6a", skin: "#f1c9a5" },
];

// Bryant Park block: library row on the north, cafes east/west (Toytown GLBs)
const BUILDINGS: Array<{ model: string; x: number; z: number; rot: number }> = [
  { model: "library", x: 0, z: -17, rot: 0 },
  { model: "bank", x: -13, z: -14, rot: Math.PI / 4 },
  { model: "cafe", x: 12, z: -13, rot: -Math.PI / 4 },
  { model: "apartment", x: -17, z: 4, rot: Math.PI / 2 },
  { model: "shop", x: 17, z: 2, rot: -Math.PI / 2 },
];
const TREES: Array<[number, number, number]> = [
  // Phase 4C tree nudge: (-8, 2) → (-11, 1) and (-4, 7) → (-9.5, 9.5) so the
  // boss nameplate is never clipped from the spawn chase camera
  [-11, 1, 1.05], [8, 3, 1.1], [-10, -8, 1.0], [9, -7, 1.05], [-9.5, 9.5, 0.95], [5, 8, 1.0],
];
const LAMPS: Array<[number, number, boolean]> = [
  [-3.5, 5, true], [3.5, 5, true], [-6, -8, false], [6, -8, false], [0, 12, false],
];


function InstancedTrees({ items }: { items: Array<[number, number, number]> }) {
  const glb = useGLTF("/models/toytown/tree.glb");
  const groups = useMemo(() => {
    const byMat = new Map<THREE.Material, THREE.BufferGeometry[]>();
    glb.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const mat = Array.isArray(m.material) ? m.material[0]! : m.material;
      const g = m.geometry.clone();
      g.applyMatrix4(m.matrixWorld);
      if (!byMat.has(mat)) byMat.set(mat, []);
      byMat.get(mat)!.push(g);
    });
    return [...byMat.entries()].map(([mat, geos]) => ({ mat, geo: mergeGeometries(geos)! }));
  }, [glb]);
  const refs = useRef<Array<THREE.InstancedMesh | null>>([]);
  useEffect(() => {
    groups.forEach((_, gi) => {
      const m = refs.current[gi];
      if (!m) return;
      items.forEach(([x, z, s], ii) => {
        m.setMatrixAt(ii, new THREE.Matrix4().makeTranslation(x, 0, z).multiply(
          new THREE.Matrix4().makeScale(s, s, s)));
      });
      m.instanceMatrix.needsUpdate = true;
      m.computeBoundingSphere();
    });
  }, [items, groups]);
  return (
    <>
      {groups.map((g, gi) => (
        <instancedMesh key={gi} args={[g.geo, g.mat, items.length]}
          ref={(m) => { refs.current[gi] = m; }} castShadow />
      ))}
    </>
  );
}

/** Merged ground: one lawn mesh + one path mesh + one asphalt perimeter. */
function BryantGround() {
  const tex = useMemo(() => ({
    grass: makeGrassTexture([3, 3]),
    concrete: makeConcreteTexture([24, 1]),
    asphalt: makeAsphaltTexture([6, 1]),
  }), []);
  return (
    <group>
      <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[PARK_HALF * 2, PARK_HALF * 2]} />
        <meshStandardMaterial map={tex.grass} />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.01, 2]} receiveShadow>
        <planeGeometry args={[4, 20]} />
        <meshStandardMaterial map={tex.concrete} />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.01, 0]}>
        <planeGeometry args={[PARK_HALF * 2 + 9, PARK_HALF * 2 + 9]} />
        <meshStandardMaterial map={tex.asphalt} />
      </mesh>
    </group>
  );
}

function BossSetPiece() {
  return (
    <group position={[BOSS.x, 0, BOSS.z]}>
      <group position={[0, 0, -0.35]}>
        <ForkWraithRig eyeGlow={0.9} variant="trap" />
      </group>
      <group position={[0, 0, 1.0]}><StoneChessTable /></group>
      {/* crimson corona: a gold additive wall washed the emerald cloak to lime */}
      <BossCorona color="#e0304d" ringColor="#ff6a80" light="#ff8a7a" />
      <BossNameplate position={[0, 5.1, 0]} text={`THE TRAP MASTER · ${BOSS.botElo} ELO`}
        stroke="#c4283f" fill="#7dffb0" glow="#0e8a55" />
    </group>
  );
}

interface SummaryLite { coin_balance: number; }

export function BryantParkScene({ childId, displayName }: { childId: string; displayName: string }) {
  const router = useRouter();
  const posRef = useRef({ x: SPAWN.x, z: SPAWN.z });
  const headingRef = useRef(Math.PI);
  const joyVecRef = useRef({ x: 0, z: 0 });
  const [summary, setSummary] = useState<SummaryLite | null>(null);
  const [status] = useState("Bryant Park — find the Trap Master and press E");
  const [nearBoss, setNearBoss] = useState(false);
  const [nearPortal, setNearPortal] = useState(false);
  const nearBossRef = useRef(false);

  // boss proximity (HUD tick, same 3.2 m radius as Washington Square)
  useEffect(() => {
    const t = setInterval(() => {
      const n = Math.hypot(posRef.current.x - BOSS.x, posRef.current.z - BOSS.z) < 3.2;
      if (n !== nearBossRef.current) { nearBossRef.current = n; setNearBoss(n); }
    }, 150);
    return () => clearInterval(t);
  }, []);
  const battleBoss = () =>
    router.push(`/table/${BOSS.tableId}?childId=${encodeURIComponent(childId)}&name=${encodeURIComponent(displayName)}`);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.key === "e" || e.key === "E") && nearBossRef.current) battleBoss();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [childId, displayName]); // eslint-disable-line react-hooks/exhaustive-deps

  // coin poll (same pattern as ParkScene)
  useEffect(() => {
    let alive = true;
    const poll = async () => {
      try {
        const res = await fetch(`/api/player/summary?child_id=${encodeURIComponent(childId)}`);
        if (!res.ok) return;
        const s = (await res.json()) as SummaryLite;
        if (!alive) return;
        if (summary && s.coin_balance > summary.coin_balance) playCoinChime();
        setSummary(s);
      } catch { /* transient */ }
    };
    void poll();
    const t = setInterval(poll, 4000);
    return () => { alive = false; clearInterval(t); };
  }, [childId]); // eslint-disable-line react-hooks/exhaustive-deps

  const goWashingtonSquare = () =>
    router.push(`/house?childId=${encodeURIComponent(childId)}&name=${encodeURIComponent(displayName)}`);

  const chip = HUD_CHIP;

  return (
    <main style={{ width: "100vw", height: "100vh", position: "relative", overflow: "hidden" }}>
      <SceneCanvas route="/zone/bryant-park" shadows
        camera={{ position: [SPAWN.x + 1.0, 3.6, SPAWN.z + 5.8], fov: 60 }}
        clearColor={SUNSET.horizon}>
        <SkyDome />
        <SunsetLighting />
        <Skyline arc={[-Math.PI, Math.PI]} count={48} />
        <BryantGround />
        <Suspense fallback={null}>
          <InstancedTrees items={TREES} />
          <MergedBlock buildings={BUILDINGS} />
        </Suspense>
        <Lamps items={LAMPS} />
        <BossSetPiece />
        <SubwayStairs position={STAIRS_POS} rotation={-Math.PI / 2}
          label="Downtown — Washington Square" onEnter={goWashingtonSquare} onNearChange={setNearPortal} />
        <LightBeams beams={BEAMS} />
        <Pedestrians walkers={WALKERS} />
        <TurfFlag zoneId={BRYANT_TURF_ZONE_ID} apiUrl="" position={FLAG_POS} />
        <BryantPlayer posRef={posRef} headingRef={headingRef} joyVecRef={joyVecRef} />
      </SceneCanvas>
      <div data-testid="bryant-zone-chip" style={{ ...chip, position: "absolute", top: 12, left: 12, zIndex: 20 }}>
        {status} · {displayName}
      </div>
      {/* Phase 4C shared KidHud. Stars are room-scoped (heatStarsByChild lives
          in the Washington Square Colyseus room) and Bryant has no room, so
          the star pill is hidden here rather than showing a fake 0; emotes
          play locally; voice is honestly "off" (no voice room in this zone). */}
      <KidHud
        childId={childId}
        displayName={displayName}
        stars={null}
        coins={summary?.coin_balance ?? null}
        voiceGranted={null}
        joyVecRef={joyVecRef}
        onEmote={() => playMoveClack()}
      >
        {nearBoss && (
          <button data-testid="tap-interact" onClick={battleBoss} style={promptStyle("#7dffb0")}>
            The Trap Master is waiting… press <b>E</b> (or tap) to battle — {BOSS.botElo} ELO boss
          </button>
        )}
        {nearPortal && (
          <button data-testid="ride-button" onClick={goWashingtonSquare} style={promptStyle("#c9a2ff")}>
            Ride Downtown · Washington Square
          </button>
        )}
      </KidHud>
      <MinimapRadar
        playerRef={posRef} headingRef={headingRef}
        buildings={[]} peers={[]} boss={{ x: BOSS.x, z: BOSS.z }}
        tables={[{ x: BOSS.x, z: BOSS.z, label: "Trap Master" }]}
        flag={{ x: FLAG_POS[0], z: FLAG_POS[2] }}
      />
    </main>
  );
}

/** local walker: WASD/arrows + joystick, clamped to the park, publishes
 * __noviceWalkerPos for the portal proximity pad */
function BryantPlayer({
  posRef, headingRef, joyVecRef,
}: {
  posRef: React.MutableRefObject<{ x: number; z: number }>;
  headingRef: React.MutableRefObject<number>;
  joyVecRef: React.MutableRefObject<{ x: number; z: number }>;
}) {
  const group = useRef<THREE.Group>(null);
  const keys = useRef<Record<string, boolean>>({});
  useEffect(() => {
    const dn = (e: KeyboardEvent) => { keys.current[e.key.toLowerCase()] = true; };
    const up = (e: KeyboardEvent) => { keys.current[e.key.toLowerCase()] = false; };
    window.addEventListener("keydown", dn); window.addEventListener("keyup", up);
    return () => { window.removeEventListener("keydown", dn); window.removeEventListener("keyup", up); };
  }, []);
  useFrame((_, dt) => {
    let dx = 0, dz = 0;
    if (keys.current["w"] || keys.current["arrowup"]) dz -= 1;
    if (keys.current["s"] || keys.current["arrowdown"]) dz += 1;
    if (keys.current["a"] || keys.current["arrowleft"]) dx -= 1;
    if (keys.current["d"] || keys.current["arrowright"]) dx += 1;
    dx += joyVecRef.current.x; dz += joyVecRef.current.z;
    const len = Math.hypot(dx, dz);
    if (len > 1) { dx /= len; dz /= len; }
    posRef.current.x = THREE.MathUtils.clamp(posRef.current.x + dx * WALK_SPEED * dt, -PARK_HALF, PARK_HALF);
    posRef.current.z = THREE.MathUtils.clamp(posRef.current.z + dz * WALK_SPEED * dt, -PARK_HALF, PARK_HALF);
    if (dx || dz) headingRef.current = Math.atan2(dx, dz);
    if (group.current) group.current.position.set(posRef.current.x, 0, posRef.current.z);
    (window as unknown as Record<string, unknown>).__noviceWalkerPos = { x: posRef.current.x, z: posRef.current.z };
  });
  return (
    <group ref={group} position={[SPAWN.x, 0, SPAWN.z]}>
      <AvatarFigure position={[0, 0, 0]} heading={headingRef.current} colorKey="ocean" label="" />
    </group>
  );
}
