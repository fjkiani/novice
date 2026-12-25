"use client";
/**
 * LivingPark.tsx — Phase 4C "living park" props, all draw-call frugal:
 *  - LightBeams: every landmark beam (boss gold / kiosk cyan / portal purple)
 *    is ONE InstancedMesh with per-instance colour → 1 draw call total.
 *  - Pedestrians: N walkers on closed sidewalk loops → 2 InstancedMeshes
 *    (body+legs merged with vertex-colour shading, heads) → 2 draw calls,
 *    independent of N. No shadows (shadow passes would double the cost).
 *  - VaultKiosk: steel cabinet + gold dial/trim + canvas "VAULT HEIST"
 *    screen, merged by material → 3 draw calls.
 */
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { useFrame } from "@react-three/fiber";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { getBeamTexture } from "./proceduralTextures";

export interface BeamSpec { x: number; z: number; color: string; height?: number; radius?: number }

export function LightBeams({ beams }: { beams: BeamSpec[] }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const mat = useRef<THREE.MeshBasicMaterial>(null);
  const geo = useMemo(() => {
    const g = new THREE.CylinderGeometry(1, 1, 1, 20, 1, true);
    g.translate(0, 0.5, 0);
    return g;
  }, []);
  useEffect(() => {
    const m = ref.current;
    if (!m) return;
    beams.forEach((b, i) => {
      const r = b.radius ?? 0.55, h = b.height ?? 16;
      m.setMatrixAt(i, new THREE.Matrix4().compose(new THREE.Vector3(b.x, 0, b.z), new THREE.Quaternion(), new THREE.Vector3(r, h, r)));
      m.setColorAt(i, new THREE.Color(b.color));
    });
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
    m.computeBoundingSphere();
  }, [beams]);
  useFrame(({ clock }) => {
    if (mat.current) mat.current.opacity = 0.55 + Math.sin(clock.elapsedTime * 2.2) * 0.12;
  });
  return (
    <instancedMesh ref={ref} args={[geo, undefined, beams.length]} renderOrder={5} frustumCulled={false}>
      <meshBasicMaterial ref={mat} color="#ffffff" map={getBeamTexture()} transparent opacity={0.6}
        side={THREE.DoubleSide} blending={THREE.AdditiveBlending} depthWrite={false} toneMapped={false} fog={false} />
    </instancedMesh>
  );
}

export type Loop = Array<[number, number]>;
export interface WalkerSpec { loop: Loop; speed: number; offset: number; shirt: string; skin: string }

/** closed-polyline sampler: distance s along the loop → position + heading */
function sampleLoop(loop: Loop, s: number): { x: number; z: number; h: number } {
  const segs = loop.map((p, i) => {
    const q = loop[(i + 1) % loop.length]!;
    return { p, q, len: Math.hypot(q[0] - p[0], q[1] - p[1]) };
  });
  const total = segs.reduce((a, b) => a + b.len, 0) || 1;
  let d = ((s % total) + total) % total;
  for (const g of segs) {
    if (d <= g.len) {
      const t = g.len ? d / g.len : 0;
      const dx = g.q[0] - g.p[0], dz = g.q[1] - g.p[1];
      return { x: g.p[0] + dx * t, z: g.p[1] + dz * t, h: Math.atan2(dx, dz) };
    }
    d -= g.len;
  }
  return { x: loop[0]![0], z: loop[0]![1], h: 0 };
}

export function Pedestrians({ walkers }: { walkers: WalkerSpec[] }) {
  const body = useRef<THREE.InstancedMesh>(null);
  const head = useRef<THREE.InstancedMesh>(null);
  const geos = useMemo(() => {
    const paint = (g: THREE.BufferGeometry, c: [number, number, number]) => {
      const n = g.getAttribute("position").count;
      const arr = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) arr.set(c, i * 3);
      g.setAttribute("color", new THREE.BufferAttribute(arr, 3));
      return g;
    };
    const torso = paint(new THREE.BoxGeometry(0.52, 0.72, 0.3).translate(0, 1.27, 0), [1, 1, 1]);
    const legL = paint(new THREE.BoxGeometry(0.2, 0.86, 0.24).translate(-0.13, 0.46, 0), [0.22, 0.22, 0.28]);
    const legR = paint(new THREE.BoxGeometry(0.2, 0.86, 0.24).translate(0.13, 0.46, 0), [0.22, 0.22, 0.28]);
    const bag = paint(new THREE.BoxGeometry(0.34, 0.4, 0.14).translate(0, 1.3, -0.22), [0.55, 0.5, 0.45]);
    [torso, legL, legR, bag].forEach((g) => { g.deleteAttribute("uv"); });
    return {
      body: mergeGeometries([torso, legL, legR, bag])!,
      head: new THREE.SphereGeometry(0.21, 12, 10).translate(0, 1.86, 0),
    };
  }, []);
  useEffect(() => {
    walkers.forEach((w, i) => {
      body.current?.setColorAt(i, new THREE.Color(w.shirt));
      head.current?.setColorAt(i, new THREE.Color(w.skin));
    });
    if (body.current?.instanceColor) body.current.instanceColor.needsUpdate = true;
    if (head.current?.instanceColor) head.current.instanceColor.needsUpdate = true;
  }, [walkers]);
  const m4 = useMemo(() => new THREE.Matrix4(), []);
  const q = useMemo(() => new THREE.Quaternion(), []);
  const up = useMemo(() => new THREE.Vector3(0, 1, 0), []);
  const v = useMemo(() => new THREE.Vector3(), []);
  const one = useMemo(() => new THREE.Vector3(1, 1, 1), []);
  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    walkers.forEach((w, i) => {
      const p = sampleLoop(w.loop, w.offset + t * w.speed);
      const bob = Math.abs(Math.sin((w.offset + t * w.speed) * 3.2)) * 0.06;
      q.setFromAxisAngle(up, p.h);
      v.set(p.x, bob, p.z);
      m4.compose(v, q, one);
      body.current?.setMatrixAt(i, m4);
      head.current?.setMatrixAt(i, m4);
    });
    if (body.current) body.current.instanceMatrix.needsUpdate = true;
    if (head.current) head.current.instanceMatrix.needsUpdate = true;
  });
  return (
    <group>
      <instancedMesh ref={body} args={[geos.body, undefined, walkers.length]} frustumCulled={false}>
        <meshStandardMaterial vertexColors roughness={0.7} />
      </instancedMesh>
      <instancedMesh ref={head} args={[geos.head, undefined, walkers.length]} frustumCulled={false}>
        <meshStandardMaterial roughness={0.6} />
      </instancedMesh>
    </group>
  );
}

/** Vault Heist street kiosk (front = local +z). */
export function VaultKiosk({ position, rotation = 0 }: { position: [number, number, number]; rotation?: number }) {
  const screenMat = useRef<THREE.MeshBasicMaterial>(null);
  const merged = useMemo(() => {
    const box = (w: number, h: number, d: number, x: number, y: number, z: number) =>
      new THREE.BoxGeometry(w, h, d).translate(x, y, z);
    const steel = mergeGeometries([
      box(1.7, 0.16, 1.15, 0, 0.08, 0),          // plinth
      box(1.35, 2.0, 0.85, 0, 1.12, 0),          // cabinet
      box(1.5, 0.14, 1.0, 0, 2.19, 0),           // cap
      box(1.45, 0.95, 0.12, 0, 2.75, -0.2),      // screen housing
    ].map((g) => { g.deleteAttribute("uv"); return g; }))!;
    const dial = new THREE.TorusGeometry(0.3, 0.06, 10, 28).translate(0, 1.3, 0.44);
    const spokes = [0, Math.PI / 3, (2 * Math.PI) / 3].map((a) =>
      new THREE.BoxGeometry(0.05, 0.52, 0.05).rotateZ(a).translate(0, 1.3, 0.45));
    const gold = mergeGeometries([
      dial, ...spokes,
      box(1.37, 0.06, 0.87, 0, 2.08, 0), box(1.37, 0.06, 0.87, 0, 0.22, 0), // trim bands
      box(0.06, 1.8, 0.06, -0.66, 1.15, 0.43), box(0.06, 1.8, 0.06, 0.66, 1.15, 0.43), // edges
      box(0.28, 0.05, 0.05, 0, 0.72, 0.45), // coin slot lip
    ].map((g) => { g.deleteAttribute("uv"); return g; }))!;
    const screen = new THREE.PlaneGeometry(1.3, 0.8).translate(0, 2.75, -0.13); // housing front face is z=-0.14
    return { steel, gold, screen };
  }, []);
  const tex = useMemo(() => {
    const c = document.createElement("canvas");
    c.width = 512; c.height = 316;
    const ctx = c.getContext("2d")!;
    const g = ctx.createLinearGradient(0, 0, 0, 316);
    g.addColorStop(0, "#06263a"); g.addColorStop(1, "#021018");
    ctx.fillStyle = g; ctx.fillRect(0, 0, 512, 316);
    ctx.strokeStyle = "#3be8ff"; ctx.lineWidth = 10; ctx.strokeRect(8, 8, 496, 300);
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillStyle = "#ffd34d"; ctx.font = "bold 82px 'Liberation Sans', sans-serif";
    ctx.shadowColor = "#ffb000"; ctx.shadowBlur = 18;
    ctx.fillText("VAULT", 256, 112);
    ctx.fillText("HEIST", 256, 200);
    ctx.shadowBlur = 0; ctx.fillStyle = "#9ff4ff"; ctx.font = "bold 30px 'Liberation Sans', sans-serif";
    ctx.fillText("5 LOCKS · BEAT THE CLOCK", 256, 272);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }, []);
  // screen faces local +z: plane normal is +z already; housing sits behind it
  return (
    <group position={position} rotation={[0, rotation, 0]}>
      <mesh geometry={merged.steel} castShadow>
        <meshStandardMaterial color="#2c3440" metalness={0.6} roughness={0.38} />
      </mesh>
      <mesh geometry={merged.gold}>
        <meshStandardMaterial color="#e7b53a" emissive="#7a5200" emissiveIntensity={0.5} metalness={0.8} roughness={0.3} />
      </mesh>
      <mesh geometry={merged.screen}>
        <meshBasicMaterial ref={screenMat} map={tex} toneMapped={false} />
      </mesh>
    </group>
  );
}
