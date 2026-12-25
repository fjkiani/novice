"use client";
/**
 * ParkScene.tsx — /house: sunset Washington Square Park seen over the
 * player's shoulder (Phase 2.5 GTA-Manhattan x Roblox overhaul).
 *
 * Extraction credits (mechanics re-authored, licenses verified):
 *  - GTA Minimap Radar HUD, 1-5 "Heat Streak Stars" and the perimeter taxi
 *    traffic loop: mikenevermiss/midnight-grid (MIT) — re-authored.
 *  - Block pattern + low-poly building kit: bpowerie25/Toytown
 *    (@toytown/models, CC0-1.0) — vendored GLBs in /models/toytown.
 *  - Landmark-claim loop: willgdjones/grand-tech-auto-sf (MIT) — boss-win
 *    turf claim re-authored for parent-gated crews (server-side only).
 *  - Sky, fog, lamps, fountain, arch, taxis, skyline, boss and avatar rigs:
 *    procedural, written for Novice (components/world/).
 *
 * Single-WebGL-context rule enforced via SceneCanvas/webgl-lock.
 */
import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import * as THREE from "three";
import { useFrame, useThree } from "@react-three/fiber";
import { useGLTF } from "@react-three/drei";
import { SceneCanvas } from "./SceneCanvas";
import { MergedBlock } from "./world/MergedBlock";
import { AvatarFigure } from "./AvatarFigure";
import type { Room } from "colyseus.js";
import { joinHouse, type PlayerAvatarView } from "@/lib/room-client";
import { MinimapRadar } from "./MinimapRadar";
import { KidHud, promptStyle, HUD_CHIP } from "./KidHud";
import { LightBeams, Pedestrians, VaultKiosk, type WalkerSpec, type BeamSpec } from "./world/LivingPark";
import { TurfFlag } from "./TurfFlag";
import { BOSS_NPC } from "./bossNpc";
import { playCoinChime, playMoveClack } from "@/lib/sfx";
import { SkyDome, SunsetLighting, Lamps, Skyline, GlowSprite, SUNSET } from "./world/WorldKit";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { ForkWraithRig, StoneChessTable, BossCorona, BossNameplate } from "./world/ForkWraith";
import { TaxiFleet } from "./world/Taxis";
import { SubwayStairs } from "./SubwayStairs";
import {
  makeAsphaltTexture, makeCobbleTexture, makeConcreteTexture, makeGrassTexture, getBeamTexture,
} from "./world/proceduralTextures";

const TURF_ZONE_ID = process.env.NEXT_PUBLIC_TURF_ZONE_ID ?? "00000000-0000-4000-8000-000000000001";

const PARK_HALF = 18; // walkable half-extent
const PARK_EDGE = 18.8; // lawn/plaza edge = inner road edge
const ROAD_C = 21; // road centre line
const ROAD_W = 4.4;
const WALK_SPEED = 4.2; // m/s
const SPAWN = { x: 0, z: 12 };
const SPAWN_HEADING = Math.PI + 0.35; // facing north, turned toward the boss
const FOUNTAIN = { x: 0, z: -2 };
const ARCH_Z = -15;
const FLAG_POS: [number, number, number] = [6.5, 0, 1];
const PORTAL = { x: -16.2, z: 15.5 };
// Phase 4C Vault Heist kiosk: east lawn edge beside the main path, angled to
// face the path/camera (front = local +z rotated toward -x/+z)
const KIOSK = { x: 6.2, z: 8.6, rot: -Math.PI / 4 };
const BEAMS: BeamSpec[] = [
  { x: BOSS_NPC.x, z: BOSS_NPC.z, color: "#ffcf3a", height: 18, radius: 0.6 },   // gold: boss
  { x: KIOSK.x, z: KIOSK.z, color: "#3be8ff", height: 14, radius: 0.45 },        // cyan: vault kiosk
  { x: PORTAL.x, z: PORTAL.z, color: "#b06cff", height: 14, radius: 0.5 },       // purple: subway portal
];
const RING = 24.5; // outer sidewalk centre line (ROAD_C + ROAD_W/2 + 1.3)
const WALKERS: WalkerSpec[] = [
  { loop: [[-RING, -RING], [RING, -RING], [RING, RING], [-RING, RING]], speed: 1.5, offset: 0, shirt: "#e0574f", skin: "#e8b48f" },
  { loop: [[-RING, RING], [RING, RING], [RING, -RING], [-RING, -RING]], speed: 1.3, offset: 40, shirt: "#4f8de0", skin: "#8d5a3b" },
  { loop: [[2.0, 16.5], [2.0, 4.6]], speed: 1.1, offset: 3, shirt: "#7ccf6a", skin: "#c99572" },
  { loop: [[-1.9, -7.4], [-1.9, -17.5]], speed: 1.0, offset: 0, shirt: "#f2c14e", skin: "#f1c9a5" },
];

// Toytown blocks outside the road ring: north row (centre gap kept open for
// the arch vista) + east/west rows. NO south buildings: the chase camera sits
// on the south side (the Phase-2 bank-wall failure mode).
const BUILDINGS: Array<{ model: string; x: number; z: number; rot: number }> = [
  { model: "apartment", x: -20, z: -29, rot: 0 },
  { model: "pub", x: -10, z: -28, rot: 0 },
  { model: "shop", x: 10, z: -28, rot: 0 },
  { model: "bank", x: 20, z: -30, rot: 0 },
  { model: "church", x: -40, z: -8, rot: Math.PI / 2 },
  { model: "apartment", x: -29, z: 6, rot: Math.PI / 2 },
  { model: "bungalow", x: -29, z: 17, rot: Math.PI / 2 },
  { model: "cafe", x: 28, z: -12, rot: -Math.PI / 2 },
  { model: "library", x: 33, z: 4, rot: -Math.PI / 2 },
  { model: "pub", x: 29, z: 17, rot: -Math.PI / 2 },
];

const TREES: Array<[number, number, number]> = [
  [-13, -9, 1.1], [13, -9, 1.15], [-15, -1, 1.0], [15, 4, 1.05],
  [-14, 13, 1.1], [13, 13, 1.0], [-9, -14, 0.95], [9, -14, 1.0],
];

const LAMPS: Array<[number, number, boolean]> = [
  [-4.4, 11, true], [4.4, 11, true], [-4.4, -8, false], [4.4, -8, false],
  [-9.5, -12.5, false], [9.5, -12.5, false], [-11, 6, false], [10.5, 6, false],
];

const BENCHES: Array<[number, number, number]> = [
  [3.9, 6, -Math.PI / 2], [3.9, -10.5, -Math.PI / 2], [-3.9, -10.5, Math.PI / 2], [-3.9, 15, Math.PI / 2],
];


function useClonedGLB(url: string, castShadow = false) {
  const glb = useGLTF(url);
  return useMemo(() => {
    // useGLTF caches ONE scene per url — clone so repeated models don't steal it
    const s = glb.scene.clone(true);
    s.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) { m.castShadow = castShadow; m.receiveShadow = false; }
    });
    return s;
  }, [glb, castShadow]);
}


/**
 * Phase 4A instanced trees: the tree GLB's meshes are grouped BY MATERIAL
 * (keeping each material's own map/color so nothing turns black) and merged
 * into one InstancedMesh per material for all 8 trees.
 */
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
    return [...byMat.entries()].map(([mat, geos]) => ({
      mat,
      geo: mergeGeometries(geos)!,
      // cast shadows like the originals; NO vertexColors: the material's own
      // map/color supplies the look (vertex colors would black-out the mesh)
      vertexColors: false,
    }));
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
        <instancedMesh
          key={gi}
          args={[g.geo, g.mat, items.length]}
          ref={(m) => { refs.current[gi] = m; }}
          castShadow
        />
      ))}
    </>
  );
}

/** Ground: plaza cobbles, 4 curbed lawns, fountain plaza, boss pad, roads, sidewalks, city floor. */
function ParkGround() {
  const tex = useMemo(() => ({
    cobble: makeCobbleTexture([9, 9]),
    plaza: makeCobbleTexture([3, 3]),
    grass: makeGrassTexture([3, 3]),
    asphaltX: makeAsphaltTexture([6, 1]),
    concrete: makeConcreteTexture([24, 1]),
  }), []);
  const lawns: Array<[number, number, number, number]> = [
    // [x0, x1, z0, z1]
    [3.2, 17.6, -17.6, -4.2], [-17.6, -3.2, -17.6, -4.2],
    [3.2, 17.6, 0.8, 17.6], [-17.6, -3.2, 0.8, 17.6],
  ];
  const curbMat = <meshStandardMaterial map={tex.concrete} color="#d8d2c4" roughness={0.85} />;
  const len = PARK_EDGE * 2 + ROAD_W * 2;
  // Phase 4A draw-call trim: static same-material geometry is merged into ONE
  // mesh per material (transforms baked; UVs preserved per plane) — identical
  // look, 4 lawns + 16 curbs + 4 roads + 4 sidewalks collapse to 4 meshes.
  const merged = useMemo(() => {
    const lawnGeos = lawns.map(([x0, x1, z0, z1]) => {
      const g = new THREE.PlaneGeometry(x1 - x0, z1 - z0);
      g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0)));
      g.translate((x0 + x1) / 2, 0.012, (z0 + z1) / 2);
      return g;
    });
    const curbGeos: THREE.BoxGeometry[] = [];
    lawns.forEach(([x0, x1, z0, z1]) => {
      ([[ (x0 + x1) / 2, z0, x1 - x0 + 0.3, 0.3 ], [ (x0 + x1) / 2, z1, x1 - x0 + 0.3, 0.3 ],
        [ x0, (z0 + z1) / 2, 0.3, z1 - z0 ], [ x1, (z0 + z1) / 2, 0.3, z1 - z0 ]] as const
      ).forEach(([cx, cz, w, d]) => {
        const g = new THREE.BoxGeometry(w, 0.18, d);
        g.translate(cx, 0.09, cz);
        curbGeos.push(g);
      });
    });
    const roads: Array<[number, number, number]> = [[0, -ROAD_C, 0], [0, ROAD_C, 0], [-ROAD_C, 0, Math.PI / 2], [ROAD_C, 0, Math.PI / 2]];
    const roadMerged = roads.map(([x, z, r], i) => {
      const g = new THREE.PlaneGeometry(len, ROAD_W);
      g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(-Math.PI / 2, 0, r)));
      g.translate(x, 0.004 + i * 0.001, z);
      return g;
    });
    const walks: Array<[number, number, number, number]> = [
      [0, -(ROAD_C + ROAD_W / 2 + 1.3), len + 5.2, 2.6], [0, ROAD_C + ROAD_W / 2 + 1.3, len + 5.2, 2.6],
      [-(ROAD_C + ROAD_W / 2 + 1.3), 0, 2.6, len], [ROAD_C + ROAD_W / 2 + 1.3, 0, 2.6, len],
    ];
    const walkGeos = walks.map(([x, z, w, d]) => {
      const g = new THREE.BoxGeometry(w, 0.16, d);
      g.translate(x, 0.08, z);
      return g;
    });
    return {
      lawns: mergeGeometries(lawnGeos)!,
      curbs: mergeGeometries(curbGeos)!,
      roads: mergeGeometries(roadMerged)!,
      walks: mergeGeometries(walkGeos)!,
    };
  }, []);
  return (
    <group>
      {/* city floor to the horizon (fog hides the edge) */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.03, 0]} receiveShadow>
        <planeGeometry args={[600, 600]} />
        <meshStandardMaterial color="#56545a" roughness={1} />
      </mesh>
      {/* park cobble base */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, 0]} receiveShadow>
        <planeGeometry args={[PARK_EDGE * 2, PARK_EDGE * 2]} />
        <meshStandardMaterial map={tex.cobble} roughness={0.9} />
      </mesh>
      {/* merged: 4 lawns (one grass mesh) + 16 stone curbs (one concrete mesh) */}
      <mesh geometry={merged.lawns} receiveShadow>
        <meshStandardMaterial map={tex.grass} roughness={1} />
      </mesh>
      <mesh geometry={merged.curbs} receiveShadow>
        {curbMat}
      </mesh>
      {/* fountain plaza disc + curb ring */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[FOUNTAIN.x, 0.02, FOUNTAIN.z]} receiveShadow>
        <circleGeometry args={[5.6, 48]} />
        <meshStandardMaterial map={tex.plaza} roughness={0.9} />
      </mesh>
      <mesh position={[FOUNTAIN.x, 0.09, FOUNTAIN.z]}>
        <cylinderGeometry args={[5.75, 5.75, 0.18, 48, 1, true]} />
        <meshStandardMaterial color="#d8d2c4" side={THREE.DoubleSide} />
      </mesh>
      {/* boss cobble pad */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[BOSS_NPC.x, 0.022, BOSS_NPC.z]} receiveShadow>
        <circleGeometry args={[3.3, 40]} />
        <meshStandardMaterial map={tex.plaza} color="#c9b9a0" roughness={0.9} />
      </mesh>
      {/* merged perimeter road ring (4 straights incl. corners) */}
      <mesh geometry={merged.roads} receiveShadow>
        <meshStandardMaterial map={tex.asphaltX} roughness={0.95} />
      </mesh>
      {/* merged outer sidewalk ring */}
      <mesh geometry={merged.walks} receiveShadow>
        <meshStandardMaterial color="#bdb6a8" roughness={0.9} />
      </mesh>
    </group>
  );
}

/** Tiered stone fountain with animated water jets. */
function Fountain() {
  const jets = useRef<THREE.Group>(null);
  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    jets.current?.children.forEach((c, i) => {
      c.scale.y = 0.85 + Math.sin(t * 5 + i * 1.3) * 0.15;
    });
  });
  const stone = <meshStandardMaterial color="#c9c2b4" roughness={0.75} />;
  const water = <meshStandardMaterial color="#5fb4d8" emissive="#2a7fb0" emissiveIntensity={0.35} metalness={0.3} roughness={0.15} />;
  // Phase 4A draw-call trim: static stone tiers + static water surfaces merge
  // to one mesh each (the animated jets stay separate — they scale per frame).
  const staticGeo = useMemo(() => {
    const mk = (rTop: number, rBot: number, h: number, seg: number, y: number) => {
      const g = new THREE.CylinderGeometry(rTop, rBot, h, seg);
      g.translate(0, y, 0);
      return g;
    };
    return {
      stone: mergeGeometries([
        mk(3.0, 3.15, 0.6, 32, 0.3),
        mk(0.38, 0.55, 1.0, 14, 1.0),
        mk(1.35, 0.5, 0.32, 24, 1.55),
        mk(0.2, 0.3, 0.7, 10, 2.05),
        mk(0.62, 0.25, 0.2, 16, 2.45),
      ])!,
      water: mergeGeometries([
        mk(2.78, 2.78, 0.06, 32, 0.58),
        mk(1.22, 1.22, 0.04, 24, 1.72),
      ])!,
    };
  }, []);
  return (
    <group position={[FOUNTAIN.x, 0, FOUNTAIN.z]}>
      <mesh geometry={staticGeo.stone} castShadow receiveShadow>
        {stone}
      </mesh>
      <mesh geometry={staticGeo.water}>
        {water}
      </mesh>
      <group ref={jets}>
        <mesh position={[0, 3.05, 0]}>
          <coneGeometry args={[0.22, 1.2, 10, 1, true]} />
          <meshBasicMaterial color="#dff6ff" transparent opacity={0.7} side={THREE.DoubleSide} depthWrite={false} />
        </mesh>
        {[...Array(6).keys()].map((i) => {
          const a = (i / 6) * Math.PI * 2;
          return (
            <mesh key={i} position={[Math.sin(a) * 1.9, 0.95, Math.cos(a) * 1.9]} rotation={[Math.cos(a) * 0.35, 0, -Math.sin(a) * 0.35]}>
              <coneGeometry args={[0.08, 0.75, 6, 1, true]} />
              <meshBasicMaterial color="#dff6ff" transparent opacity={0.65} side={THREE.DoubleSide} depthWrite={false} />
            </mesh>
          );
        })}
      </group>
    </group>
  );
}

/** Washington Square Arch: extruded marble face with a true arched opening. */
function TheArch() {
  const geom = useMemo(() => {
    const s = new THREE.Shape();
    s.moveTo(-5, 0); s.lineTo(5, 0); s.lineTo(5, 11); s.lineTo(-5, 11); s.lineTo(-5, 0);
    const hole = new THREE.Path();
    hole.moveTo(-3, 0); hole.lineTo(3, 0); hole.lineTo(3, 5.2);
    hole.absarc(0, 5.2, 3, 0, Math.PI, false);
    hole.lineTo(-3, 0);
    s.holes.push(hole);
    const g = new THREE.ExtrudeGeometry(s, { depth: 2, bevelEnabled: true, bevelSize: 0.08, bevelThickness: 0.08, bevelSegments: 1, curveSegments: 24 });
    g.translate(0, 0, -1);
    return g;
  }, []);
  const marble = <meshStandardMaterial color="#efe9de" roughness={0.55} />;
  return (
    <group position={[0, 0, ARCH_Z]}>
      <mesh geometry={geom} castShadow receiveShadow>
        {marble}
      </mesh>
      {/* cornice + attic band + frieze */}
      <mesh position={[0, 11.25, 0]} castShadow>
        <boxGeometry args={[10.9, 0.5, 2.5]} />
        {marble}
      </mesh>
      <mesh position={[0, 9.3, 1.09]}>
        <boxGeometry args={[9.2, 0.6, 0.06]} />
        <meshStandardMaterial color="#d9d0bf" roughness={0.6} />
      </mesh>
      <mesh position={[0, 8.4, 1.07]} rotation={[0, 0, 0]}>
        <torusGeometry args={[3.1, 0.14, 8, 32, Math.PI]} />
        <meshStandardMaterial color="#d9d0bf" />
      </mesh>
      {/* warm uplight on the face */}
      <GlowSprite position={[0, 6, 1.6]} color="#ffcf9a" size={9} opacity={0.18} />
    </group>
  );
}

/** Phase 4A: one InstancedMesh per bench part (3 draw calls for all benches). */
function Benches({ items }: { items: Array<[number, number, number]> }) {
  const n = items.length;
  const refs = useRef<Array<THREE.InstancedMesh | null>>([]);
  const parts = useMemo(() => ([
    { geo: new THREE.BoxGeometry(1.8, 0.08, 0.5), pos: [0, 0.46, 0], shadow: true,
      mat: new THREE.MeshStandardMaterial({ color: "#7a4e2c", roughness: 0.8 }) },
    { geo: new THREE.BoxGeometry(1.8, 0.4, 0.06), pos: [0, 0.8, -0.22], shadow: true,
      mat: new THREE.MeshStandardMaterial({ color: "#7a4e2c", roughness: 0.8 }) },
    { geo: new THREE.BoxGeometry(0.08, 0.46, 0.46), pos: [-0.75, 0.23, 0],
      mat: new THREE.MeshStandardMaterial({ color: "#1f2a24", metalness: 0.5, roughness: 0.5 }) },
    { geo: new THREE.BoxGeometry(0.08, 0.46, 0.46), pos: [0.75, 0.23, 0],
      mat: new THREE.MeshStandardMaterial({ color: "#1f2a24", metalness: 0.5, roughness: 0.5 }) },
  ]), []);
  useEffect(() => {
    parts.forEach((_, pi) => {
      const m = refs.current[pi];
      if (!m) return;
      items.forEach(([x, z, rot], ii) => {
        const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, rot, 0));
        m.setMatrixAt(ii, new THREE.Matrix4().compose(new THREE.Vector3(x, 0, z), q, new THREE.Vector3(1, 1, 1)));
      });
      m.instanceMatrix.needsUpdate = true;
      m.computeBoundingSphere();
    });
  }, [items, parts]);
  return (
    <>
      {parts.map((p, pi) => (
        <instancedMesh key={pi} args={[p.geo, p.mat, n]} ref={(m) => { refs.current[pi] = m; }} castShadow={p.shadow} />
      ))}
    </>
  );
}

/** GTA chase camera: fixed north yaw (WASD/joystick stay screen-relative),
 * behind + above the right shoulder, spring-follow via exponential lerp. */
function ChaseCam({ posRef }: { posRef: React.MutableRefObject<{ x: number; z: number }> }) {
  const { camera } = useThree();
  const first = useRef(true);
  const look = useMemo(() => new THREE.Vector3(), []);
  const want = useMemo(() => new THREE.Vector3(), []);
  useFrame((_, dt) => {
    const p = posRef.current;
    want.set(p.x + 1.2, 3.8, p.z + 6.2);
    const a = first.current ? 1 : 1 - Math.exp(-Math.min(dt, 0.1) * 6);
    camera.position.lerp(want, a);
    look.set(camera.position.x - 1.2, 1.2, camera.position.z - 16.2);
    camera.lookAt(look);
    if (first.current) {
      const pc = camera as THREE.PerspectiveCamera;
      pc.fov = 60;
      pc.updateProjectionMatrix();
      first.current = false;
    }
  });
  return null;
}

/** Fork Wraith set-piece: cobble pad, stone table, rig, corona, nameplate. */
function BossSetPiece() {
  return (
    <group position={[BOSS_NPC.x, 0, BOSS_NPC.z]}>
      <group position={[0, 0, -0.35]}>
        <ForkWraithRig eyeGlow={0.95} />
      </group>
      <group position={[0, 0, 1.0]}>
        <StoneChessTable />
      </group>
      <BossCorona />
      <BossNameplate position={[0, 5.1, 0]} text={`THE FORK WRAITH · ${BOSS_NPC.botElo} ELO`} />
    </group>
  );
}

/** Phase 4B: subway stairwell portal (NW corner, clear of benches/trees). */
function SubwayPortal({ onEnter, onNearChange }: { onEnter: () => void; onNearChange: (n: boolean) => void }) {
  return <SubwayStairs position={[PORTAL.x, 0, PORTAL.z]} rotation={Math.PI / 4}
    label="Uptown — Bryant Park" onEnter={onEnter} onNearChange={onNearChange} />;
}
function ParkPlayer({
  posRef, headingRef, roomRef, joyVecRef,
}: {
  posRef: React.MutableRefObject<{ x: number; z: number }>;
  headingRef: React.MutableRefObject<number>;
  roomRef: React.MutableRefObject<Room | null>;
  joyVecRef: React.MutableRefObject<{ x: number; z: number }>;
}) {
  const keys = useRef<Record<string, boolean>>({});
  const lastSent = useRef(0);
  const group = useRef<THREE.Group>(null);

  useEffect(() => {
    const down = (e: KeyboardEvent) => { keys.current[e.key.toLowerCase()] = true; };
    const up = (e: KeyboardEvent) => { keys.current[e.key.toLowerCase()] = false; };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
    };
  }, []);

  useFrame((_, dt) => {
    const k = keys.current;
    const j = joyVecRef.current;
    let dx = (k["d"] || k["arrowright"] ? 1 : 0) - (k["a"] || k["arrowleft"] ? 1 : 0) + j.x;
    let dz = (k["s"] || k["arrowdown"] ? 1 : 0) - (k["w"] || k["arrowup"] ? 1 : 0) + j.z;
    if (dx !== 0 || dz !== 0) {
      const len = Math.hypot(dx, dz);
      dx /= len; dz /= len;
      posRef.current.x = THREE.MathUtils.clamp(posRef.current.x + dx * WALK_SPEED * dt, -PARK_HALF, PARK_HALF);
      posRef.current.z = THREE.MathUtils.clamp(posRef.current.z + dz * WALK_SPEED * dt, -PARK_HALF, PARK_HALF);
      headingRef.current = Math.atan2(dx, dz);
      const now = Date.now();
      if (roomRef.current && now - lastSent.current > 100) {
        lastSent.current = now;
        roomRef.current.send("avatar_move", { x: posRef.current.x, z: posRef.current.z, heading: headingRef.current });
      }
    }
    if (group.current) {
      group.current.position.set(posRef.current.x, 0, posRef.current.z);
      (window as unknown as Record<string, unknown>).__noviceWalkerPos = { x: posRef.current.x, z: posRef.current.z };
      group.current.rotation.y = headingRef.current;
    }
  });

  return (
    <group ref={group} />
  );
}

interface SummaryLite {
  coin_balance: number;
  inventory: Array<{ item_key: string; category: string; equipped: boolean }>;
}

export function ParkScene({ childId, displayName }: { childId: string; displayName: string }) {
  const router = useRouter();
  const [players, setPlayers] = useState<Record<string, PlayerAvatarView>>({});
  const [myStars, setMyStars] = useState(0);
  const [status, setStatus] = useState("connecting…");
  const [nearBoss, setNearBoss] = useState(false);
  const [summary, setSummary] = useState<SummaryLite | null>(null);
  const [nearKiosk, setNearKiosk] = useState(false);
  const [nearPortal, setNearPortal] = useState(false);
  const nearKioskRef = useRef(false);
  const posRef = useRef({ x: SPAWN.x, z: SPAWN.z });
  const headingRef = useRef(SPAWN_HEADING);
  const joyVecRef = useRef({ x: 0, z: 0 });
  const roomRef = useRef<Room | null>(null);
  const nearBossRef = useRef(false);

  useEffect(() => {
    let room: Room | null = null;
    let disposed = false;
    void (async () => {
      try {
        room = await joinHouse("shared_lobby", {
          houseId: "washington-square-park",
          approverChildIds: [childId], // self-hosted shared pod: auto-approved host
          mode: "shared",
          childId,
          displayName,
        });
        roomRef.current = room;
        const snapshot = () => {
          if (disposed || !room) return;
          const state = room.state as unknown as {
            players: { forEach(cb: (v: PlayerAvatarView, k: string) => void): void };
            heatStarsByChild: { get(k: string): number | undefined };
            houseId: string;
          };
          const next: Record<string, PlayerAvatarView> = {};
          state.players?.forEach((v, k) => { next[k] = v; });
          setPlayers(next);
          setMyStars(state.heatStarsByChild?.get(childId) ?? 0);
        };
        room.onStateChange(snapshot);
        snapshot();
        setStatus("Washington Square Park — walk up to the Fork Wraith and press E");
      } catch (e) {
        setStatus(`room error: ${String((e as Error).message ?? e)}`);
      }
    })();
    return () => {
      disposed = true;
      void room?.leave();
    };
  }, [childId, displayName]);

  // live coin balance + equip state (coin_ledger via BFF → FastAPI → Postgres)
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
      } catch { /* transient; next poll retries */ }
    };
    void poll();
    const t = setInterval(poll, 4000);
    return () => { alive = false; clearInterval(t); };
  }, [childId]); // eslint-disable-line react-hooks/exhaustive-deps

  // boss proximity → interact prompt (checked at HUD tick, not per frame)
  useEffect(() => {
    const t = setInterval(() => {
      const d = Math.hypot(posRef.current.x - BOSS_NPC.x, posRef.current.z - BOSS_NPC.z);
      const near = d < 3.2;
      if (near !== nearBossRef.current) {
        nearBossRef.current = near;
        setNearBoss(near);
      }
      const dk = Math.hypot(posRef.current.x - KIOSK.x, posRef.current.z - KIOSK.z);
      const nk = dk < 2.6;
      if (nk !== nearKioskRef.current) {
        nearKioskRef.current = nk;
        setNearKiosk(nk);
      }
    }, 150);
    return () => clearInterval(t);
  }, []);

  // E to battle the boss; /table/[id] is a separate route → full WebGL dispose
  const battleBoss = () =>
    router.push(`/table/boss-fork-wraith?childId=${encodeURIComponent(childId)}&name=${encodeURIComponent(displayName)}`);

  // Phase 4B: subway portal to Bryant Park (second 3D zone)
  const goBryantPark = () =>
    router.push(`/zone/bryant-park?childId=${encodeURIComponent(childId)}&name=${encodeURIComponent(displayName)}`);
  // Phase 4C: the street kiosk opens Vault Heist directly
  const openVault = () =>
    router.push(`/missions?childId=${encodeURIComponent(childId)}&name=${encodeURIComponent(displayName)}&mode=vault`);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "e" && e.key !== "E") return;
      if (nearBossRef.current) battleBoss();
      else if (nearKioskRef.current) openVault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [router, childId, displayName]); // eslint-disable-line react-hooks/exhaustive-deps

  const sendEmote = (emoteKey: string) => {
    roomRef.current?.send("send_emote", { emoteKey, tableId: "" });
    playMoveClack();
  };

  const mySessionId = roomRef.current?.sessionId ?? "";
  const peerList = Object.entries(players).filter(([sid]) => sid !== mySessionId);
  const me = players[mySessionId];
  const equippedItems = (summary?.inventory ?? []).filter((i) => i.equipped);
  const mySkin = equippedItems.find((i) => i.category === "skin")?.item_key ?? "ocean";
  const myCrown = equippedItems.some((i) => i.category === "avatar_item");


  const chip = HUD_CHIP;

  return (
    <main style={{ width: "100vw", height: "100vh", position: "relative", overflow: "hidden" }}>
      <SceneCanvas route="/house" shadows camera={{ position: [SPAWN.x + 1.2, 3.8, SPAWN.z + 6.2], fov: 60 }} clearColor={SUNSET.horizon}>
        <fog attach="fog" args={[SUNSET.fog, 45, 190]} />
        <SkyDome />
        <SunsetLighting target={[0, 0, 2]} extent={24} />
        <ChaseCam posRef={posRef} />
        <ParkGround />
        <Fountain />
        <TheArch />
        <Skyline radiusMin={85} radiusMax={130} count={64} arc={[-Math.PI * 0.62, Math.PI * 0.62]} />
        <Lamps items={LAMPS} />
        <Benches items={BENCHES} />
        <TaxiFleet count={6} laneHalf={ROAD_C} speed={6} scale={1.5}
          parked={[{ x: 10, z: -(ROAD_C + 1.2), heading: -Math.PI / 2 },
                   { x: -9, z: -(ROAD_C + 1.2), heading: -Math.PI / 2 }]} />
        <Suspense fallback={null}>
          <InstancedTrees items={TREES} />
          <MergedBlock buildings={BUILDINGS} />
        </Suspense>
        {/* Street Boss set-piece: hooded Fork Wraith + stone table + gold corona */}
        <BossSetPiece />
        <SubwayPortal onEnter={goBryantPark} onNearChange={setNearPortal} />
        {/* Phase 4C living park: landmark beams (1 draw), kiosk (3), walkers (2) */}
        <LightBeams beams={BEAMS} />
        <VaultKiosk position={[KIOSK.x, 0, KIOSK.z]} rotation={KIOSK.rot} />
        <Pedestrians walkers={WALKERS} />
        {/* crew turf flag — live color from turf_zones via FastAPI, glowing beacon */}
        <TurfFlag zoneId={TURF_ZONE_ID} apiUrl="" position={FLAG_POS} />
        <ParkPlayer posRef={posRef} headingRef={headingRef} roomRef={roomRef} joyVecRef={joyVecRef} />
        {peerList.map(([sid, p], i) => (
          <AvatarFigure
            key={sid}
            position={[p.x || -4 + i * 2, 0, p.z || -4]}
            heading={p.heading}
            colorKey={p.avatarSkinKey}
            label={p.displayName}
          />
        ))}
        {/* MY avatar (equipped skin + crown render live from player_inventory) */}
        <ParkAvatarCrownBridge colorKey={mySkin} crown={myCrown} childId={childId} displayName={displayName} posRef={posRef} headingRef={headingRef} />
      </SceneCanvas>

      {/* ---- ARCADE HUD LAYER (shared KidHud): corners only, centre stays clear ---- */}
      <KidHud
        childId={childId}
        displayName={displayName}
        stars={myStars}
        coins={summary?.coin_balance ?? null}
        voiceGranted={me?.voiceGranted ?? false}
        joyVecRef={joyVecRef}
        onEmote={sendEmote}
      >
        {nearBoss && (
          <button data-testid="tap-interact" onClick={battleBoss} style={promptStyle("#E9ED4C")}>
            The Fork Wraith is waiting… press <b>E</b> (or tap) to battle — {BOSS_NPC.botElo} ELO boss
          </button>
        )}
        {nearKiosk && (
          <button data-testid="kiosk-interact" onClick={openVault} style={promptStyle("#3be8ff")}>
            Vault Heist kiosk · press <b>E</b> (or tap) to crack 5 locks
          </button>
        )}
        {nearPortal && (
          <button data-testid="ride-button" onClick={goBryantPark} style={promptStyle("#c9a2ff")}>
            Ride Uptown · Bryant Park
          </button>
        )}
      </KidHud>

      <MinimapRadar
        playerRef={posRef}
        headingRef={headingRef}
        buildings={BUILDINGS}
        peers={peerList.map(([, p]) => ({ x: p.x, z: p.z }))}
        boss={{ x: BOSS_NPC.x, z: BOSS_NPC.z }}
        tables={[{ x: BOSS_NPC.x, z: BOSS_NPC.z, label: "boss" }]}
        flag={{ x: FLAG_POS[0], z: FLAG_POS[2] }}
      />

      <div style={{ ...chip, position: "absolute", top: 12, left: 12, zIndex: 20 }}>
        {status}
      </div>
    </main>
  );
}

/**
 * RENDERS MY equipped avatar (skin color + golden crown) INSIDE the canvas:
 * ParkPlayer owns the moving group; this component draws the equipped look
 * at the same live position. (Kept separate so equip state re-renders do not
 * remount the walk controller.)
 */
function ParkAvatarCrownBridge({
  colorKey, crown, childId, displayName, posRef, headingRef,
}: {
  colorKey: string;
  crown: boolean;
  childId: string;
  displayName: string;
  posRef: React.MutableRefObject<{ x: number; z: number }>;
  headingRef: React.MutableRefObject<number>;
}) {
  return (
    <group>
      <FollowCopy posRef={posRef} headingRef={headingRef}>
        <AvatarFigure position={[0, 0, 0]} heading={0} colorKey={colorKey} label={displayName} crown={crown} />
      </FollowCopy>
    </group>
  );
}

function FollowCopy({
  posRef, headingRef, children,
}: {
  posRef: React.MutableRefObject<{ x: number; z: number }>;
  headingRef: React.MutableRefObject<number>;
  children: React.ReactNode;
}) {
  const g = useRef<THREE.Group>(null);
  useFrame(() => {
    if (g.current) {
      g.current.position.set(posRef.current.x, 0, posRef.current.z);
      g.current.rotation.y = headingRef.current;
    }
  });
  return <group ref={g}>{children}</group>;
}
