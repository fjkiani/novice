"use client";
/**
 * ForkWraith.tsx — the Street Boss rig (procedural): hooded cloak, void face,
 * glowing eyes with additive halos, skeletal hands, gentle hover bob.
 * Used at full scale in /house (with its stone chess table + gold corona)
 * and enlarged behind the board in /table.
 */
import { useMemo, useRef } from "react";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { useFrame } from "@react-three/fiber";
import { GlowSprite } from "./WorldKit";
import { getBeamTexture, makeBoardTexture } from "./proceduralTextures";

/** rig palettes: the Fork Wraith (violet) and the Phase 4C Trap Master
 * variant (emerald cloak, crimson hem/rim/eyes) — same merged geometry, so
 * the variant costs zero extra draw calls. */
export const RIG_PALETTES = {
  wraith: { cloak: "#2a1642", cloakDark: "#1a0d2b", rim: "#4a2a6e", eye: "#7dffcf" },
  trap: { cloak: "#0e5a3a", cloakDark: "#8c1c2c", rim: "#c4283f", eye: "#ff5a6a" },
} as const;
export type RigVariant = keyof typeof RIG_PALETTES;

export function ForkWraithRig({ eyeGlow = 0.8, reach = 0.0, variant = "wraith" }:
  { eyeGlow?: number; reach?: number; variant?: RigVariant }) {
  const { cloak: CLOAK, cloakDark: CLOAK_DARK, rim: RIM, eye: EYE } = RIG_PALETTES[variant];
  const bob = useRef<THREE.Group>(null);
  useFrame(({ clock }) => {
    if (bob.current) bob.current.position.y = Math.sin(clock.elapsedTime * 1.6) * 0.06;
  });
  // Phase 4A draw-call trim: only the PARENT group animates (bob), so all
  // static child geometry is merged by material — identical look, ~21 meshes
  // -> 8 (sleeve rotations are mount-time constants, baked into the merge).
  const merged = useMemo(() => {
    const M = (geo: THREE.BufferGeometry,
               tf: { p?: [number, number, number]; r?: [number, number, number]; s?: [number, number, number] }) => {
      const m = new THREE.Matrix4().compose(
        new THREE.Vector3(...(tf.p ?? [0, 0, 0])),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(...(tf.r ?? [0, 0, 0]))),
        new THREE.Vector3(...(tf.s ?? [1, 1, 1])));
      geo.applyMatrix4(m);
      return geo;
    };
    const cloakParts = [
      M(new THREE.SphereGeometry(0.5, 16, 12), { p: [0, 1.95, 0], s: [1.2, 0.62, 0.9] }),   // shoulders
      M(new THREE.SphereGeometry(0.43, 18, 14), { p: [0, 2.38, -0.02], s: [1, 1.12, 1.05] }), // hood shell
      M(new THREE.ConeGeometry(0.26, 0.5, 10), { p: [0, 2.82, -0.16], r: [-0.45, 0, 0] }),    // hood peak
    ];
    // sleeves: mount-time rotations are constants — bake them
    const sleeveParts: THREE.BufferGeometry[] = [];
    const boneParts: THREE.BufferGeometry[] = [];
    ([-1, 1] as const).forEach((side) => {
      const arm = new THREE.Matrix4().compose(
        new THREE.Vector3(side * 0.52, 1.92, 0.05),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.9 - reach, 0, side * 0.18)),
        new THREE.Vector3(1, 1, 1));
      const sleeve = new THREE.CylinderGeometry(0.13, 0.22, 0.9, 10);
      sleeve.translate(0, -0.42, 0); sleeve.applyMatrix4(arm);
      sleeveParts.push(sleeve);
      const hand = new THREE.SphereGeometry(0.11, 10, 8);
      hand.translate(0, -0.95, 0); hand.applyMatrix4(arm);
      boneParts.push(hand);
      ([-0.05, 0, 0.05] as const).forEach((fx) => {
        const f = new THREE.BoxGeometry(0.025, 0.16, 0.025);
        f.translate(fx, -1.08, 0.02); f.applyMatrix4(arm);
        boneParts.push(f);
      });
    });
    const hemParts = [...Array(10).keys()].map((i) => {
      const a = (i / 10) * Math.PI * 2;
      return M(new THREE.ConeGeometry(0.16, 0.34, 4),
               { p: [Math.sin(a) * 0.82, 0.12, Math.cos(a) * 0.82], r: [Math.PI, 0, 0] });
    });
    return {
      robe: M(new THREE.CylinderGeometry(0.42, 0.9, 1.9, 14, 1, true), { p: [0, 0.95, 0] }),
      cloak: mergeGeometries(cloakParts)!,
      sleeves: mergeGeometries(sleeveParts)!,
      hem: mergeGeometries(hemParts)!,
      bones: mergeGeometries(boneParts)!,
      eyes: mergeGeometries(([-0.11, 0.11] as const).map((ex) =>
        M(new THREE.SphereGeometry(0.055, 10, 8), { p: [ex, 2.36, 0.45], s: [1.3, 0.75, 1] })))!,
    };
  }, [reach]);
  return (
    <group ref={bob}>
      {/* robe */}
      <mesh geometry={merged.robe} castShadow>
        <meshStandardMaterial color={CLOAK} roughness={0.92} side={THREE.DoubleSide} />
      </mesh>
      {/* shoulders + hood shell + hood peak (one cloak mesh) */}
      <mesh geometry={merged.cloak} castShadow>
        <meshStandardMaterial color={CLOAK} roughness={0.92} />
      </mesh>
      {/* sleeves (one cloak mesh, mount-time reach baked) */}
      <mesh geometry={merged.sleeves} castShadow>
        <meshStandardMaterial color={CLOAK} roughness={0.92} />
      </mesh>
      {/* tattered hem spikes */}
      <mesh geometry={merged.hem}>
        <meshStandardMaterial color={CLOAK_DARK} roughness={0.95} />
      </mesh>
      {/* skeletal hands + fingers */}
      <mesh geometry={merged.bones}>
        <meshStandardMaterial color="#d8dccb" roughness={0.6} />
      </mesh>
      {/* hood rim (lighter edge so the opening reads) */}
      <mesh position={[0, 2.33, 0.3]} rotation={[0.15, 0, 0]}>
        <torusGeometry args={[0.3, 0.06, 8, 20]} />
        <meshStandardMaterial color={RIM} roughness={0.8} />
      </mesh>
      {/* void face */}
      <mesh position={[0, 2.32, 0.24]} scale={[1, 1.1, 0.7]}>
        <sphereGeometry args={[0.29, 16, 12]} />
        <meshBasicMaterial color="#040208" />
      </mesh>
      {/* glowing eyes (one mesh + one sprite each) */}
      <mesh geometry={merged.eyes}>
        <meshBasicMaterial color={EYE} toneMapped={false} />
      </mesh>
      {[-0.11, 0.11].map((ex) => (
        <GlowSprite key={ex} position={[ex, 2.36, 0.5]} color={EYE} size={0.75} opacity={eyeGlow} />
      ))}
    </group>
  );
}

/** Stone chess table with an inset board and a few pieces mid-game. */
export function StoneChessTable() {
  const boardTex = useMemo(() => makeBoardTexture("#efe5cf", "#6e5a4a"), []);
  return (
    <group>
      <mesh position={[0, 0.42, 0]} castShadow>
        <cylinderGeometry args={[0.2, 0.32, 0.84, 10]} />
        <meshStandardMaterial color="#8f8b84" roughness={0.85} />
      </mesh>
      <mesh position={[0, 0.9, 0]} castShadow receiveShadow>
        <boxGeometry args={[1.3, 0.12, 1.3]} />
        <meshStandardMaterial color="#a19c94" roughness={0.7} />
      </mesh>
      <mesh position={[0, 0.965, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[1.0, 1.0]} />
        <meshStandardMaterial map={boardTex} roughness={0.6} />
      </mesh>
      {[[-0.31, 0.19, true], [0.06, -0.06, false], [0.31, 0.31, true], [-0.19, -0.31, false]].map(([px, pz, w], i) => (
        <mesh key={i} position={[px as number, 1.04, pz as number]}>
          <coneGeometry args={[0.045, 0.16, 8]} />
          <meshStandardMaterial color={w ? "#f6efdc" : "#1b1b22"} />
        </mesh>
      ))}
    </group>
  );
}

/** Pulsing gold corona cylinder + ground ring + one warm point light. */
export function BossCorona({ radius = 2.6, height = 3.4, color = "#ffcf3a", ringColor = "#ffe066", light = "#ffd34d" }:
  { radius?: number; height?: number; color?: string; ringColor?: string; light?: string }) {
  const wall = useRef<THREE.MeshBasicMaterial>(null);
  const ring = useRef<THREE.Mesh>(null);
  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    if (wall.current) wall.current.opacity = 0.42 + Math.sin(t * 3) * 0.14;
    if (ring.current) ring.current.rotation.z = t * 1.2;
  });
  return (
    <group>
      <mesh position={[0, height / 2, 0]} renderOrder={4}>
        <cylinderGeometry args={[radius, radius, height, 40, 1, true]} />
        <meshBasicMaterial ref={wall} color={color} map={getBeamTexture()} transparent opacity={0.5}
          side={THREE.DoubleSide} blending={THREE.AdditiveBlending} depthWrite={false} toneMapped={false} />
      </mesh>
      <mesh ref={ring} position={[0, 0.05, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <torusGeometry args={[radius, 0.09, 10, 64]} />
        <meshBasicMaterial color={ringColor} toneMapped={false} />
      </mesh>
      <mesh position={[0, 0.03, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <circleGeometry args={[radius, 40]} />
        <meshBasicMaterial color={color} transparent opacity={0.16} blending={THREE.AdditiveBlending} depthWrite={false} />
      </mesh>
      <pointLight position={[0, 2.4, 0]} color={light} intensity={9} distance={10} decay={2} />
    </group>
  );
}

/** Canvas nameplate sprite: default "THE FORK WRAITH · 800 ELO". */
export function BossNameplate({ position, scale = 1, text = "THE FORK WRAITH · 800 ELO",
  stroke = "#ffd34d", fill = "#ffe066", glow = "#ffb000" }:
  { position: [number, number, number]; scale?: number; text?: string; stroke?: string; fill?: string; glow?: string }) {
  const tex = useMemo(() => {
    const c = document.createElement("canvas");
    c.width = 1024; c.height = 128;
    const ctx = c.getContext("2d")!;
    ctx.fillStyle = "rgba(14,8,28,0.86)";
    ctx.beginPath(); ctx.roundRect(4, 4, 1016, 120, 26); ctx.fill();
    ctx.strokeStyle = stroke; ctx.lineWidth = 6; ctx.stroke();
    ctx.fillStyle = fill;
    let fs = 60;
    ctx.font = `bold ${fs}px 'Liberation Sans', sans-serif`;
    while (ctx.measureText(text).width > 940 && fs > 30) {
      fs -= 2; ctx.font = `bold ${fs}px 'Liberation Sans', sans-serif`;
    }
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.shadowColor = glow; ctx.shadowBlur = 16;
    ctx.fillText(text, 512, 66);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }, [text, stroke, fill, glow]);
  return (
    <sprite position={position} scale={[5.2 * scale, 0.65 * scale, 1]} renderOrder={6}>
      <spriteMaterial map={tex} transparent depthWrite={false} fog={false} toneMapped={false} />
    </sprite>
  );
}
