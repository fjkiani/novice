"use client";
/**
 * AvatarFigure.tsx — Phase 2.5 Roblox-style articulated avatar (procedural):
 * blocky head with eyes + hair, jacket torso, arms and legs pivoting at the
 * shoulder/hip and swinging with measured ground speed (walk cycle), idle
 * breathing bob. Equipped cosmetics render OVERSIZED and live from
 * player_inventory: golden crown (avatar_item), copper knight helmet
 * (skin_knight_copper), neon aura (skin_neon_army). Every avatar also wears a
 * base player halo ring at its feet (GTA-style player marker, not a cosmetic).
 */
import { useMemo, useRef } from "react";
import * as THREE from "three";
import { useFrame } from "@react-three/fiber";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { GlowSprite } from "./world/WorldKit";
import { getBeamTexture } from "./world/proceduralTextures";

const SKIN_COLORS: Record<string, string> = {
  default: "#FD9BED",
  copper: "#FF9400",
  ocean: "#0279EE",
  skin_knight_copper: "#c8691e",
  skin_neon_army: "#39FF14",
};

const SKIN_TONE = "#f2c9a0";
const PANTS = "#2d3a5a";
const HAIR = "#3a2416";

/**
 * Phase 4C draw-call trim: rigid parts that move together are merged into ONE
 * geometry with per-part vertex colours (same boxes, positions and colours as
 * the Phase 2.5 rig — only the draw calls change). Linear-space vertex colours
 * match what `color=` on a material would produce under ColorManagement.
 */
type Part = { size: [number, number, number]; pos: [number, number, number]; color: string; rot?: [number, number, number]; geo?: THREE.BufferGeometry };
function mergeParts(parts: Part[]): THREE.BufferGeometry {
  return mergeGeometries(parts.map((pt) => {
    const g = (pt.geo ?? new THREE.BoxGeometry(...pt.size)).clone();
    if (g.getAttribute("uv")) g.deleteAttribute("uv");
    if (pt.rot) g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(...pt.rot)));
    g.translate(...pt.pos);
    const ng = g.index ? g.toNonIndexed() : g;
    const c = new THREE.Color(pt.color);
    const n = ng.getAttribute("position").count;
    const arr = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) arr.set([c.r, c.g, c.b], i * 3);
    ng.setAttribute("color", new THREE.BufferAttribute(arr, 3));
    return ng;
  }))!;
}

function Crown() {
  // band + 6 spikes → one gold mesh; 6 gems → one vertex-coloured mesh; glow
  // sprite kept (3 draw calls instead of 14)
  const geo = useMemo(() => {
    const spikes = 6;
    const goldParts: Part[] = [{ size: [0, 0, 0], pos: [0, 0, 0], color: "#ffffff",
      geo: new THREE.CylinderGeometry(0.46, 0.5, 0.28, 12, 1, true) }];
    const gemParts: Part[] = [];
    for (let i = 0; i < spikes; i++) {
      const a = (i / spikes) * Math.PI * 2;
      const x = Math.sin(a) * 0.46, z = Math.cos(a) * 0.46;
      goldParts.push({ size: [0, 0, 0], pos: [x, 0.3, z], color: "#ffffff", geo: new THREE.ConeGeometry(0.12, 0.38, 4) });
      gemParts.push({ size: [0, 0, 0], pos: [x, 0.54, z], color: i % 2 ? "#ff3b6b" : "#3be8ff", geo: new THREE.SphereGeometry(0.06, 8, 6) });
    }
    return { gold: mergeParts(goldParts), gems: mergeParts(gemParts) };
  }, []);
  return (
    <group position={[0, 2.66, 0]} data-crown>
      <mesh geometry={geo.gold} castShadow>
        <meshStandardMaterial color="#f4c542" metalness={0.9} roughness={0.22} emissive="#f4b400" emissiveIntensity={0.45} side={THREE.DoubleSide} />
      </mesh>
      <mesh geometry={geo.gems}>
        <meshBasicMaterial vertexColors toneMapped={false} />
      </mesh>
      <GlowSprite position={[0, 0.2, 0]} color="#ffcf3a" size={2.0} opacity={0.7} />
    </group>
  );
}

function KnightHelmet() {
  return (
    <group position={[0, 2.27, 0]}>
      <mesh castShadow>
        <boxGeometry args={[0.8, 0.76, 0.78]} />
        <meshStandardMaterial color="#c8691e" metalness={0.85} roughness={0.3} />
      </mesh>
      <mesh position={[0, 0.04, 0.4]}>
        <boxGeometry args={[0.6, 0.08, 0.02]} />
        <meshBasicMaterial color="#120a04" />
      </mesh>
      <mesh position={[0, 0.58, -0.05]} rotation={[-0.3, 0, 0]}>
        <coneGeometry args={[0.16, 0.6, 8]} />
        <meshStandardMaterial color="#e2342b" roughness={0.6} />
      </mesh>
    </group>
  );
}

function NeonAura() {
  const mat = useRef<THREE.MeshBasicMaterial>(null);
  useFrame(({ clock }) => {
    if (mat.current) mat.current.opacity = 0.5 + Math.sin(clock.elapsedTime * 4) * 0.15;
  });
  return (
    <group>
      <mesh position={[0, 1.4, 0]} renderOrder={4}>
        <cylinderGeometry args={[0.95, 0.95, 2.8, 24, 1, true]} />
        <meshBasicMaterial ref={mat} color="#39FF14" map={getBeamTexture()} transparent opacity={0.5}
          side={THREE.DoubleSide} blending={THREE.AdditiveBlending} depthWrite={false} toneMapped={false} />
      </mesh>
      <GlowSprite position={[0, 1.4, 0]} color="#39FF14" size={3.2} opacity={0.35} />
    </group>
  );
}

function PlayerHalo({ color }: { color: string }) {
  const ring = useRef<THREE.Mesh>(null);
  useFrame(({ clock }) => {
    if (ring.current) {
      const s = 1 + Math.sin(clock.elapsedTime * 3) * 0.06;
      ring.current.scale.set(s, s, 1);
    }
  });
  return (
    <group position={[0, 0.04, 0]} rotation={[-Math.PI / 2, 0, 0]}>
      <mesh ref={ring}>
        <ringGeometry args={[0.72, 0.9, 40]} />
        <meshBasicMaterial color={color} transparent opacity={0.85} blending={THREE.AdditiveBlending} depthWrite={false} toneMapped={false} />
      </mesh>
      <mesh>
        <circleGeometry args={[0.72, 32]} />
        <meshBasicMaterial color={color} transparent opacity={0.18} blending={THREE.AdditiveBlending} depthWrite={false} />
      </mesh>
    </group>
  );
}

export function AvatarFigure({
  position,
  heading,
  colorKey,
  label,
  crown = false,
}: {
  position: [number, number, number];
  heading: number;
  colorKey: string;
  label: string;
  /** render the golden crown (avatar_item cosmetic, live from player_inventory) */
  crown?: boolean;
}) {
  const jacket = SKIN_COLORS[colorKey] ?? SKIN_COLORS.default!;
  const helmet = colorKey === "skin_knight_copper";
  const aura = colorKey === "skin_neon_army";
  const root = useRef<THREE.Group>(null);
  const body = useRef<THREE.Group>(null);
  const legL = useRef<THREE.Group>(null);
  const legR = useRef<THREE.Group>(null);
  const armL = useRef<THREE.Group>(null);
  const armR = useRef<THREE.Group>(null);
  const motion = useRef({ last: new THREE.Vector3(NaN, 0, 0), speed: 0, phase: 0 });
  const tmp = useMemo(() => new THREE.Vector3(), []);

  useFrame(({ clock }, dt) => {
    if (!root.current) return;
    root.current.getWorldPosition(tmp);
    const m = motion.current;
    const d = Number.isNaN(m.last.x) ? 0 : tmp.distanceTo(m.last);
    m.last.copy(tmp);
    const inst = dt > 0 ? Math.min(d / dt, 8) : 0;
    m.speed += (inst - m.speed) * Math.min(1, dt * 10);
    m.phase += dt * (2.2 + m.speed * 1.6);
    const amp = Math.min(1, m.speed / 3.5) * 0.8;
    const sw = Math.sin(m.phase) * amp;
    if (legL.current) legL.current.rotation.x = sw;
    if (legR.current) legR.current.rotation.x = -sw;
    if (armL.current) armL.current.rotation.x = -sw * 0.9;
    if (armR.current) armR.current.rotation.x = sw * 0.9;
    if (body.current) {
      body.current.position.y = amp > 0.05
        ? Math.abs(Math.sin(m.phase)) * 0.08
        : Math.sin(clock.elapsedTime * 2) * 0.02;
    }
  });

  const tagTexture = useMemo(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 256;
    canvas.height = 64;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "rgba(10,12,24,0.72)";
    ctx.beginPath(); ctx.roundRect(2, 2, 252, 60, 24); ctx.fill();
    ctx.fillStyle = "#fff";
    ctx.font = "bold 30px 'Liberation Sans', sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(label.slice(0, 14), 128, 33);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }, [label]);

  const rig = useMemo(() => {
    const collar = new THREE.Color(jacket).offsetHSL(0, 0, -0.12).getStyle();
    const core: Part[] = [
      { size: [0.98, 0.95, 0.5], pos: [0, 1.42, 0], color: jacket },
      { size: [0.34, 0.86, 0.02], pos: [0, 1.4, 0.255], color: "#f4f4f4" },
      { size: [0.6, 0.5, 0.02], pos: [0, 1.42, -0.256], color: collar },
      { size: [0.66, 0.62, 0.62], pos: [0, 2.26, 0], color: SKIN_TONE },
    ];
    if (!helmet) {
      core.push({ size: [0.72, 0.18, 0.68], pos: [0, 2.6, -0.02], color: HAIR });
      core.push({ size: [0.72, 0.46, 0.1], pos: [0, 2.36, -0.3], color: HAIR });
    }
    return {
      core: mergeParts(core),
      leg: mergeParts([
        { size: [0.42, 0.86, 0.44], pos: [0, -0.44, 0], color: PANTS },
        { size: [0.44, 0.14, 0.54], pos: [0, -0.88, 0.04], color: "#1b1b1f" },
      ]),
      arm: mergeParts([
        { size: [0.36, 0.74, 0.42], pos: [0, -0.36, 0], color: jacket },
        { size: [0.32, 0.2, 0.36], pos: [0, -0.82, 0], color: SKIN_TONE },
      ]),
      face: mergeParts([
        { size: [0.09, 0.13, 0.02], pos: [-0.13, 2.31, 0.315], color: "#141414" },
        { size: [0.09, 0.13, 0.02], pos: [0.13, 2.31, 0.315], color: "#141414" },
        { size: [0.22, 0.045, 0.02], pos: [0, 2.13, 0.315], color: "#7a2b2b" },
      ]),
    };
  }, [jacket, helmet]);

  return (
    <group ref={root} position={position} rotation={[0, heading, 0]}>
      <PlayerHalo color={aura ? "#39FF14" : "#3be8ff"} />
      {aura && <NeonAura />}
      <group ref={body}>
        {/* legs (pivot at hip): pants + shoe merged per leg */}
        {[[-0.23, legL], [0.23, legR]].map(([x, ref]) => (
          <group key={x as number} ref={ref as React.RefObject<THREE.Group>} position={[x as number, 0.95, 0]}>
            <mesh geometry={rig.leg} castShadow>
              <meshStandardMaterial vertexColors roughness={0.55} />
            </mesh>
          </group>
        ))}
        {/* torso (jacket + shirt panel + collar) + head + hair: one rigid mesh */}
        <mesh geometry={rig.core} castShadow>
          <meshStandardMaterial vertexColors roughness={0.55} {...(aura ? { emissive: "#39FF14", emissiveIntensity: 0.2 } : {})} />
        </mesh>
        {/* arms (pivot at shoulder): sleeve + hand merged per arm */}
        {[[-0.68, armL], [0.68, armR]].map(([x, ref]) => (
          <group key={x as number} ref={ref as React.RefObject<THREE.Group>} position={[x as number, 1.84, 0]}>
            <mesh geometry={rig.arm} castShadow>
              <meshStandardMaterial vertexColors roughness={0.55} />
            </mesh>
          </group>
        ))}
        {/* eyes + mouth (unlit) */}
        <mesh geometry={rig.face}>
          <meshBasicMaterial vertexColors />
        </mesh>
        {helmet && <KnightHelmet />}
        {crown && <Crown />}
      </group>
      {/* Phase 4C: no label → no tag (an empty label used to draw a blank
          grey pill above the avatar, e.g. Ada in Bryant Park) */}
      {label.trim() !== "" && (
        <sprite position={[0, crown ? 3.95 : 3.0, 0]} scale={[1.3, 0.33, 1]}>
          <spriteMaterial map={tagTexture} depthWrite={false} />
        </sprite>
      )}
    </group>
  );
}
