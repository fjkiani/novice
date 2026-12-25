"use client";
/**
 * Taxis.tsx — procedural yellow cabs looping the park's perimeter road.
 * Traffic mechanic re-authored from mikenevermiss/midnight-grid (MIT):
 * deterministic time-based positions along a closed lane path (no physics),
 * heading = path tangent. Geometry is in-code (no downloaded models).
 */
import { useMemo, useRef } from "react";
import * as THREE from "three";
import { useFrame } from "@react-three/fiber";

/** Rounded-rectangle lane loop: half-extent h, corner radius r (counter-clockwise). */
function makeLoop(h: number, r: number) {
  const s = h - r; // straight half-length
  const straight = 2 * s;
  const arc = (Math.PI / 2) * r;
  const L = 4 * straight + 4 * arc;
  // returns [x, z, heading]
  return {
    L,
    at(d: number): [number, number, number] {
      let u = ((d % L) + L) % L;
      // segment order: south (→+x), SE arc, east (→−z), NE arc, north (→−x), NW arc, west (→+z), SW arc
      const segs: Array<(t: number) => [number, number, number]> = [
        (t) => [-s + t, h, Math.PI / 2],
        (t) => { const a = t / r; return [s + Math.sin(a) * r, s + Math.cos(a) * r, Math.PI / 2 + a]; },
        (t) => [h, s - t, Math.PI],
        (t) => { const a = t / r; return [s + Math.cos(a) * r, -s - Math.sin(a) * r, Math.PI + a]; },
        (t) => [s - t, -h, -Math.PI / 2],
        (t) => { const a = t / r; return [-s - Math.sin(a) * r, -s - Math.cos(a) * r, -Math.PI / 2 + a]; },
        (t) => [-h, -s + t, 0],
        (t) => { const a = t / r; return [-s - Math.cos(a) * r, s + Math.sin(a) * r, a]; },
      ];
      const lens = [straight, arc, straight, arc, straight, arc, straight, arc];
      for (let i = 0; i < 8; i++) {
        if (u <= lens[i]!) return segs[i]!(u);
        u -= lens[i]!;
      }
      return segs[0]!(0);
    },
  };
}

// ---------- Phase 4A instanced fleet ----------
// One InstancedMesh PER PART for the whole fleet (moving + parked): 8 cabs x
// 12 meshes (~96 draw calls) collapses to 8 draw calls. Per-frame the cab
// matrices are recomposed and instanceMatrix.needsUpdate = true; the approved
// Phase 2.5 look (proportions, colors, lights) is unchanged.

interface CabTransform { x: number; z: number; heading: number }

interface CabPart {
  key: string; geo: THREE.BoxGeometry | THREE.CylinderGeometry;
  pos: [number, number, number]; mat: THREE.Material;
  rot?: [number, number, number]; shadow?: boolean;
}

const CAB_PARTS: CabPart[] = [
  { key: "body", geo: new THREE.BoxGeometry(1.8, 0.6, 4.0), pos: [0, 0.55, 0], mat: new THREE.MeshStandardMaterial({ color: "#f7c400", roughness: 0.35, metalness: 0.25 }), shadow: true },
  { key: "cabin", geo: new THREE.BoxGeometry(1.6, 0.5, 2.1), pos: [0, 1.08, -0.15], mat: new THREE.MeshStandardMaterial({ color: "#1c2433", roughness: 0.15, metalness: 0.6 }), shadow: true },
  { key: "roof", geo: new THREE.BoxGeometry(1.62, 0.06, 2.0), pos: [0, 1.36, -0.15], mat: new THREE.MeshStandardMaterial({ color: "#f7c400", roughness: 0.35 }) },
  { key: "stripe", geo: new THREE.BoxGeometry(1.82, 0.1, 3.0), pos: [0, 0.62, 0], mat: new THREE.MeshStandardMaterial({ color: "#111111" }) },
  { key: "sign", geo: new THREE.BoxGeometry(0.7, 0.22, 0.3), pos: [0, 1.5, -0.15], mat: new THREE.MeshStandardMaterial({ color: "#fff6c8", emissive: "#ffe27a", emissiveIntensity: 2.2, toneMapped: false }) },
  { key: "head0", geo: new THREE.BoxGeometry(0.36, 0.16, 0.04), pos: [-0.6, 0.6, 2.01], mat: new THREE.MeshBasicMaterial({ color: "#fffbe0", toneMapped: false }) },
  { key: "head1", geo: new THREE.BoxGeometry(0.36, 0.16, 0.04), pos: [0.6, 0.6, 2.01], mat: new THREE.MeshBasicMaterial({ color: "#fffbe0", toneMapped: false }) },
  { key: "tail0", geo: new THREE.BoxGeometry(0.36, 0.14, 0.04), pos: [-0.6, 0.6, -2.01], mat: new THREE.MeshBasicMaterial({ color: "#ff2a2a", toneMapped: false }) },
  { key: "tail1", geo: new THREE.BoxGeometry(0.36, 0.14, 0.04), pos: [0.6, 0.6, -2.01], mat: new THREE.MeshBasicMaterial({ color: "#ff2a2a", toneMapped: false }) },
  { key: "wheel0", geo: new THREE.CylinderGeometry(0.34, 0.34, 0.26, 12), pos: [-0.9, 0.34, 1.3], rot: [0, 0, Math.PI / 2], mat: new THREE.MeshStandardMaterial({ color: "#141414", roughness: 0.9 }) },
  { key: "wheel1", geo: new THREE.CylinderGeometry(0.34, 0.34, 0.26, 12), pos: [0.9, 0.34, 1.3], rot: [0, 0, Math.PI / 2], mat: new THREE.MeshStandardMaterial({ color: "#141414", roughness: 0.9 }) },
  { key: "wheel2", geo: new THREE.CylinderGeometry(0.34, 0.34, 0.26, 12), pos: [-0.9, 0.34, -1.3], rot: [0, 0, Math.PI / 2], mat: new THREE.MeshStandardMaterial({ color: "#141414", roughness: 0.9 }) },
  { key: "wheel3", geo: new THREE.CylinderGeometry(0.34, 0.34, 0.26, 12), pos: [0.9, 0.34, -1.3], rot: [0, 0, Math.PI / 2], mat: new THREE.MeshStandardMaterial({ color: "#141414", roughness: 0.9 }) },
];

export function TaxiFleet({
  count = 6, laneHalf = 21, cornerR = 3.2, speed = 6.5, scale = 1.4,
  parked = [] as Array<{ x: number; z: number; heading: number }>,
}: {
  count?: number; laneHalf?: number; cornerR?: number; speed?: number; scale?: number;
  parked?: Array<{ x: number; z: number; heading: number }>;
}) {
  const loop = useMemo(() => makeLoop(laneHalf, cornerR), [laneHalf, cornerR]);
  const total = count + parked.length;
  const partRefs = useRef<Array<THREE.InstancedMesh | null>>([]);

  const compose = useMemo(() => {
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    const pos = new THREE.Vector3();
    const scl = new THREE.Vector3();
    return (cab: CabTransform, part: CabPart) => {
      e.set(0, cab.heading, 0);
      q.setFromEuler(e);
      pos.set(cab.x, 0, cab.z);
      scl.setScalar(scale);
      m.compose(pos, q, scl);
      const local = new THREE.Matrix4().compose(
        new THREE.Vector3(...part.pos),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(...(part.rot ?? [0, 0, 0]))),
        new THREE.Vector3(1, 1, 1),
      );
      void part;
      return m.clone().multiply(local);
    };
  }, [scale]);

  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    const cabs: CabTransform[] = [];
    for (let i = 0; i < count; i++) {
      const [x, z, hd] = loop.at(t * speed + (i / count) * loop.L + loop.L * 0.04);
      cabs.push({ x, z, heading: hd });
    }
    for (const p of parked) cabs.push({ ...p });
    CAB_PARTS.forEach((part, pi) => {
      const mesh = partRefs.current[pi];
      if (!mesh) return;
      cabs.forEach((cab, ci) => {
        mesh.setMatrixAt(ci, compose(cab, part));
      });
      mesh.instanceMatrix.needsUpdate = true;   // redline §5: smooth animation
    });
  });

  return (
    <>
      {CAB_PARTS.map((part, pi) => (
        <instancedMesh
          key={part.key}
          args={[part.geo, part.mat, total]}
          ref={(m) => { partRefs.current[pi] = m; }}
          castShadow={part.shadow}
        />
      ))}
    </>
  );
}
