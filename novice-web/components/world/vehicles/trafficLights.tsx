"use client";
/**
 * trafficLights.tsx — cycling traffic signals for the real 5 Av intersections.
 *
 * Port of mikenevermiss/midnight-grid (MIT) index.html:356-384: phases are pure
 * functions of sim time, TL={G:11,Y:2,AR:1}, per-intersection offset (i*5+j*7),
 * and bulbs are ONE InstancedMesh whose instanceColor is updated behind a
 * dirty flag (updateSignals, :379-384). Pole/arm/head geometry is merged into
 * ONE instanced mesh. Total: 2 draw calls for the whole signal system.
 *
 * Intersection positions come from the shipped data/vehicleProps.json — real
 * M5 southbound stop coordinates ("5 AV/W 36 ST", "5 AV/W 44 ST",
 * "5 AV/W 52 ST", MTA bzwk-3hb4 payload, saved in sources/nyc_apis/mta/).
 * The game never calls Socrata/MTA at runtime.
 */
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { useFrame } from "@react-three/fiber";
import { lightState } from "./kinematic";
import { buildBulbGeometry, buildLightPoleGeometry, makeSharedVehicleMaterial } from "./vehicleMeshes";
import VEHICLE_PROPS from "./data/vehicleProps.json";

/** Signal bulb colors (position encodes the color for colorblind players:
 * red top, amber middle, green bottom — same order midnight-grid uses). */
const SIG_ON = ["#ff3b30", "#ffb300", "#2ecc40"].map((c) => new THREE.Color(c));
const SIG_OFF = ["#3a1410", "#3a2c0a", "#0f3a16"].map((c) => new THREE.Color(c));

export function TrafficLights({ simTimeRef }: { simTimeRef: React.MutableRefObject<number> }) {
  const lights = useMemo(
    () =>
      VEHICLE_PROPS.lights.map((l) => {
        if (l.pos.length !== 2) throw new Error(`vehicleProps.json: light ${l.id} pos must be [x, z]`);
        return { id: l.id, pos: [l.pos[0]!, l.pos[1]!] as [number, number], headingDeg: l.headingDeg };
      }),
    []
  );
  const poles = useMemo(() => buildLightPoleGeometry(), []);
  const bulbs = useMemo(() => buildBulbGeometry(), []);
  const material = useMemo(() => makeSharedVehicleMaterial(), []);
  const bulbMat = useMemo(() => new THREE.MeshStandardMaterial({ roughness: 0.4 }), []);
  const poleRef = useRef<THREE.InstancedMesh>(null);
  const bulbRef = useRef<THREE.InstancedMesh>(null);
  const phaseLast = useRef<number[]>(lights.map(() => -1));

  // static pole transforms once (mast arm faces the road center of the SB approach)
  useEffect(() => {
    const poleMesh = poleRef.current;
    const bulbMesh = bulbRef.current;
    if (!poleMesh || !bulbMesh) return;
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    lights.forEach((l, i) => {
      e.set(0, Math.PI - (l.headingDeg * Math.PI) / 180 + Math.PI / 2, 0);
      q.setFromEuler(e);
      m.compose(new THREE.Vector3(l.pos[0], 0, l.pos[1]), q, new THREE.Vector3(1, 1, 1));
      poleMesh.setMatrixAt(i, m);
      // bulbs stack vertically inside the head: red (top), amber, green (bottom),
      // positioned in pole-local space, then transformed by the pole matrix
      for (let b = 0; b < 3; b++) {
        const local = new THREE.Vector3(0, 4.82 - b * 0.36, 2.25).applyMatrix4(m);
        bulbMesh.setMatrixAt(i * 3 + b, new THREE.Matrix4().setPosition(local));
      }
      bulbMesh.setColorAt(i * 3 + 0, SIG_OFF[0]!);
      bulbMesh.setColorAt(i * 3 + 1, SIG_OFF[1]!);
      bulbMesh.setColorAt(i * 3 + 2, SIG_OFF[2]!);
    });
    poleMesh.instanceMatrix.needsUpdate = true;
    poleMesh.computeBoundingSphere();
    bulbMesh.instanceMatrix.needsUpdate = true;
    bulbMesh.computeBoundingSphere();
    if (bulbMesh.instanceColor) bulbMesh.instanceColor.needsUpdate = true;
  }, [lights]);

  useFrame(() => {
    const mesh = bulbRef.current;
    if (!mesh) return;
    let dirty = false;
    for (let k = 0; k < lights.length; k++) {
      // midnight-grid per-intersection offset (i*5+j*7); our lights sit at
      // grid coords (k, 0) along 5 Av. Axis 1 = north-south (5 Av traffic).
      const state = lightState(simTimeRef.current, k, 0, 1);
      if (phaseLast.current[k] === state) continue;
      phaseLast.current[k] = state;
      dirty = true;
      const on = 2 - state; // bulb order: red, yellow, green
      for (let b = 0; b < 3; b++) mesh.setColorAt(k * 3 + b, b === on ? SIG_ON[b]! : SIG_OFF[b]!);
    }
    if (dirty && mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  });

  return (
    <>
      <instancedMesh ref={poleRef} args={[poles, material, lights.length]} />
      <instancedMesh ref={bulbRef} args={[bulbs, bulbMat, lights.length * 3]} />
    </>
  );
}
