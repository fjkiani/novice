/**
 * vehicleMeshes.ts — original low-poly vehicle + traffic-light geometry, built in code.
 * No downloaded models, no emoji, no SVG sprites here: every mesh is a merged
 * BufferGeometry with per-part vertex colors, so a whole vehicle renders in ONE
 * draw call (same mergeParts pattern as components/AvatarFigure.tsx).
 *
 * Draw-call design (see INTEGRATION.md for the full account):
 *   1 InstancedMesh for all cabs, 1 for all bikes, 1 for all ground halo rings,
 *   1 for all traffic-light poles+arms+housings, 1 for all signal bulbs.
 */
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

type Part = {
  size?: [number, number, number];
  geo?: THREE.BufferGeometry;
  pos: [number, number, number];
  color: string;
  rot?: [number, number, number];
};

const box = (size: [number, number, number]) => new THREE.BoxGeometry(...size);
const cyl = (rt: number, rb: number, h: number, seg = 12) => new THREE.CylinderGeometry(rt, rb, h, seg);

/** Merge parts into ONE vertex-colored BufferGeometry (linear-space colors, same
 * convention as AvatarFigure.mergeParts). Geometry faces local +z. */
export function mergeParts(parts: Part[]): THREE.BufferGeometry {
  const merged = mergeGeometries(
    parts.map((pt) => {
      const g = (pt.geo ?? box(pt.size ?? [1, 1, 1])).clone();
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
    })
  )!;
  return merged;
}

/** NYC taxi yellow — matches the approved house cab color (components/world/Taxis.tsx). */
export const CAB_YELLOW = "#f7c400";
/** Phylo palette accents: cab halo amber, bike halo blue (colorblind-safe pair). */
export const HALO_CAB = "#FF9400";
export const HALO_BIKE = "#0279EE";

/** Low-poly Yellow Cab (~4.7 m x 1.9 m x 1.5 m), facing local +z. 1 merged geometry. */
export function buildCabGeometry(): THREE.BufferGeometry {
  const wheel = cyl(0.34, 0.34, 0.22, 10);
  wheel.rotateZ(Math.PI / 2);
  const parts: Part[] = [
    // body + greenhouse
    { size: [1.9, 0.62, 4.7], pos: [0, 0.66, 0], color: CAB_YELLOW },
    { size: [1.7, 0.55, 2.3], pos: [0, 1.22, -0.2], color: "#1c2433" }, // window band
    { size: [1.62, 0.1, 2.1], pos: [0, 1.52, -0.2], color: CAB_YELLOW }, // roof
    // checker band (original abstraction of the livery, not any trademarked art)
    { size: [1.92, 0.14, 3.2], pos: [0, 0.52, -0.2], color: "#20232a" },
    // bumpers
    { size: [1.94, 0.2, 0.3], pos: [0, 0.45, 2.34], color: "#2a2d33" },
    { size: [1.94, 0.2, 0.3], pos: [0, 0.45, -2.34], color: "#2a2d33" },
    // wheels
    { geo: wheel, pos: [-0.95, 0.34, 1.55], color: "#101014" },
    { geo: wheel, pos: [0.95, 0.34, 1.55], color: "#101014" },
    { geo: wheel.clone(), pos: [-0.95, 0.34, -1.55], color: "#101014" },
    { geo: wheel.clone(), pos: [0.95, 0.34, -1.55], color: "#101014" },
    // roof TAXI lamp (bright panel reads as the lamp; emissive comes from the halo ring)
    { size: [0.66, 0.2, 0.3], pos: [0, 1.66, -0.2], color: "#fff7d6" },
    // headlights / taillights
    { size: [0.34, 0.14, 0.06], pos: [-0.62, 0.72, 2.36], color: "#fff3c4" },
    { size: [0.34, 0.14, 0.06], pos: [0.62, 0.72, 2.36], color: "#fff3c4" },
    { size: [0.34, 0.14, 0.06], pos: [-0.62, 0.72, -2.36], color: "#d7263d" },
    { size: [0.34, 0.14, 0.06], pos: [0.62, 0.72, -2.36], color: "#d7263d" },
  ];
  return mergeParts(parts);
}

/** Citi-Bike-style blue share bike (~1.7 m x 0.6 m), facing local +z. 1 merged geometry. */
export function buildBikeGeometry(): THREE.BufferGeometry {
  const wheel = cyl(0.34, 0.34, 0.07, 12);
  wheel.rotateZ(Math.PI / 2);
  return mergeParts([
    { geo: wheel, pos: [0, 0.34, 0.55], color: "#14141a" },
    { geo: wheel.clone(), pos: [0, 0.34, -0.55], color: "#14141a" },
    // frame triangle
    { size: [0.06, 0.06, 1.0], pos: [0, 0.6, 0.05], color: "#0279EE" },
    { size: [0.06, 0.5, 0.06], pos: [0, 0.62, 0.5], rot: [0.7, 0, 0], color: "#0279EE" },
    { size: [0.06, 0.45, 0.06], pos: [0, 0.62, -0.38], rot: [-0.5, 0, 0], color: "#0279EE" },
    // handlebar + stem
    { size: [0.52, 0.045, 0.045], pos: [0, 0.98, 0.62], color: "#0279EE" },
    { size: [0.05, 0.28, 0.05], pos: [0, 0.86, 0.58], rot: [0.25, 0, 0], color: "#20242c" },
    // seat
    { size: [0.16, 0.06, 0.3], pos: [0, 0.94, -0.32], color: "#14141a" },
    // front basket (share-bike silhouette)
    { size: [0.34, 0.24, 0.28], pos: [0, 0.72, 0.62], color: "#cfd6dd" },
    // pedal + crank hint
    { size: [0.26, 0.05, 0.05], pos: [0, 0.34, 0.1], color: "#20242c" },
  ]);
}

/** Traffic-light pole + mast arm + head housing, facing local +z (arm reaches +z over the road). */
export function buildLightPoleGeometry(): THREE.BufferGeometry {
  return mergeParts([
    { geo: cyl(0.09, 0.12, 5.2, 8), pos: [0, 2.6, 0], color: "#2e3440" },
    { size: [0.12, 0.12, 2.4], pos: [0, 5.05, 1.2], color: "#2e3440" }, // mast arm
    { size: [0.34, 1.05, 0.3], pos: [0, 4.55, 2.25], color: "#20242c" }, // 3-bulb head
  ]);
}

/** One signal bulb (sphere); 3 per head, instanced with per-instance color. */
export function buildBulbGeometry(): THREE.BufferGeometry {
  return new THREE.SphereGeometry(0.1, 8, 6);
}

/** Ground halo ring that marks a rideable vehicle (pulses in VehicleSystem). */
export function buildHaloGeometry(): THREE.BufferGeometry {
  const g = new THREE.RingGeometry(1.7, 2.05, 28);
  g.rotateX(-Math.PI / 2);
  return g;
}

/** One shared standard material for every merged vehicle/pole mesh (vertex colors on). */
export function makeSharedVehicleMaterial(): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.15 });
}

/** Transparent halo material (per-instance color via instanceColor). */
export function makeHaloMaterial(): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false });
}
