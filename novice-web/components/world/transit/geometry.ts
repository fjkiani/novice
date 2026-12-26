/**
 * geometry.ts — draw-call discipline helpers for the TransitSystem.
 *
 * EVERY static transit chunk is ONE merged BufferGeometry with per-vertex
 * colors rendered by ONE shared MeshStandardMaterial({ vertexColors: true })
 * => 1 draw call per chunk regardless of part count (SYNTHESIS budget: the
 * whole transit system must stay <= 20 draw calls).
 */
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

const tmpColor = new THREE.Color();

/** One box with a baked vertex color, optionally transformed. */
export function coloredBox(
  w: number, h: number, d: number, color: string,
  x = 0, y = 0, z = 0, ry = 0,
): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  if (ry !== 0) g.rotateY(ry);
  g.translate(x, y, z);
  paint(g, color);
  return g;
}

/** One vertical cylinder with a baked vertex color. */
export function coloredCylinder(
  rTop: number, rBottom: number, h: number, seg: number, color: string,
  x = 0, y = 0, z = 0,
): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(rTop, rBottom, h, seg);
  g.translate(x, y, z);
  paint(g, color);
  return g;
}

function paint(g: THREE.BufferGeometry, color: string): void {
  tmpColor.set(color);
  const n = g.attributes.position?.count ?? 0;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    arr[i * 3] = tmpColor.r; arr[i * 3 + 1] = tmpColor.g; arr[i * 3 + 2] = tmpColor.b;
  }
  g.setAttribute("color", new THREE.BufferAttribute(arr, 3));
  // strip unused attributes so mergeGeometries sees a uniform attribute set
  g.deleteAttribute("uv");
}

/** Merge colored parts into ONE geometry (1 draw call). */
export function mergeColored(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  if (!merged) throw new Error("transit: mergeGeometries returned null");
  return merged;
}

/** Flat horizontal ribbon following a polyline (track bed, road strip). */
export function ribbon(
  pts: [number, number][], width: number, y: number, color: string,
): THREE.BufferGeometry {
  const pos: number[] = []; const nor: number[] = []; const col: number[] = []; const idx: number[] = [];
  tmpColor.set(color);
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i]!; const b = pts[i + 1]!;
    const dx = b[0] - a[0]; const dz = b[1] - a[1];
    const len = Math.hypot(dx, dz) || 1;
    const px = (-dz / len) * (width / 2); const pz = (dx / len) * (width / 2);
    const base = pos.length / 3;
    pos.push(
      a[0] + px, y, a[1] + pz, a[0] - px, y, a[1] - pz,
      b[0] + px, y, b[1] + pz, b[0] - px, y, b[1] - pz,
    );
    for (let k = 0; k < 4; k++) { nor.push(0, 1, 0); col.push(tmpColor.r, tmpColor.g, tmpColor.b); }
    idx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  return g;
}

/** Vertical wall along a polyline, offset laterally by `off` (signed, left of travel). */
export function wallAlong(
  pts: [number, number][], off: number, height: number, y0: number, color: string,
): THREE.BufferGeometry {
  const pos: number[] = []; const nor: number[] = []; const col: number[] = []; const idx: number[] = [];
  tmpColor.set(color);
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i]!; const b = pts[i + 1]!;
    const dx = b[0] - a[0]; const dz = b[1] - a[1];
    const len = Math.hypot(dx, dz) || 1;
    const ox = (-dz / len) * off; const oz = (dx / len) * off;
    const base = pos.length / 3;
    pos.push(
      a[0] + ox, y0, a[1] + oz, a[0] + ox, y0 + height, a[1] + oz,
      b[0] + ox, y0, b[1] + oz, b[0] + ox, y0 + height, b[1] + oz,
    );
    const nx = dx / len; const nz = dz / len; // face inward-ish (double-sided material not needed: bed + walls both visible from inside)
    for (let k = 0; k < 4; k++) { nor.push(nx, 0, nz); col.push(tmpColor.r, tmpColor.g, tmpColor.b); }
    idx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  return g;
}

/** Arc-length sample of a polyline: position + travel heading. */
export function sampleAt(pts: [number, number][], arc: number[], s: number): { x: number; z: number; angle: number } {
  const total = arc[arc.length - 1] ?? 0;
  const sc = Math.max(0, Math.min(total, s));
  // binary search the segment
  let lo = 0; let hi = arc.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if ((arc[mid] ?? 0) <= sc) lo = mid; else hi = mid;
  }
  const a = pts[lo] ?? [0, 0]; const b = pts[lo + 1] ?? a;
  const segLen = (arc[lo + 1] ?? arc[lo] ?? 0) - (arc[lo] ?? 0);
  const t = segLen > 0 ? (sc - (arc[lo] ?? 0)) / segLen : 0;
  const x = a[0] + (b[0] - a[0]) * t;
  const z = a[1] + (b[1] - a[1]) * t;
  const angle = Math.atan2(b[0] - a[0], b[1] - a[1]); // yaw so +z faces travel dir
  return { x, z, angle };
}

/** Chase camera (ported pattern: midnight-grid index.html:855-873 — speed-scaled follow). */
export function chaseCam(
  cam: THREE.PerspectiveCamera,
  targetX: number, targetY: number, targetZ: number, angle: number, speed: number, dt: number,
): void {
  const dist = 11 + Math.min(14, speed * 0.55);
  const cx = targetX - Math.sin(angle) * dist;
  const cz = targetZ - Math.cos(angle) * dist;
  const cy = targetY + 7.5 + Math.min(4, speed * 0.18);
  const k = 1 - Math.exp(-dt * 3.2);
  cam.position.x += (cx - cam.position.x) * k;
  cam.position.y += (cy - cam.position.y) * k;
  cam.position.z += (cz - cam.position.z) * k;
  cam.lookAt(targetX, targetY + 1.2, targetZ);
}
