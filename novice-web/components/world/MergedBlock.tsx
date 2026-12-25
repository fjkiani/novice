"use client";

/**
 * MergedBlock.tsx — Phase 4C draw-call trim.
 *
 * Phase 4A merged each building GLB by material (one mesh per material PER
 * building: 10 buildings x 4-7 = ~56 draw calls on /house). The Toytown kit
 * is untextured and its materials are NAMED constant colours shared across
 * models (wall_cream, window, roof_slate, door, ...), so the whole block can
 * be merged by material NAME across every building: one draw call per unique
 * material (~18 on /house, ~16 on Bryant). Same look — each merged mesh keeps
 * the original material object (colour/roughness) of its first occurrence.
 */
import { useMemo } from "react";
import * as THREE from "three";
import { useGLTF } from "@react-three/drei";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

export type BlockBuilding = { model: string; x: number; z: number; rot: number };

export function MergedBlock({ buildings, scale = 0.8 }: { buildings: BlockBuilding[]; scale?: number }) {
  const models = useMemo(() => [...new Set(buildings.map((b) => b.model))], [buildings]);
  const gltfs = useGLTF(models.map((m) => `/models/toytown/${m}.glb`)) as unknown as Array<{ scene: THREE.Group }>;

  const parts = useMemo(() => {
    const byName = new Map<string, { mat: THREE.Material; geos: THREE.BufferGeometry[] }>();
    const sceneOf = new Map(models.map((m, i) => [m, gltfs[i]!.scene]));
    const place = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    for (const b of buildings) {
      const scene = sceneOf.get(b.model)!;
      scene.updateMatrixWorld(true);
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), b.rot);
      place.compose(new THREE.Vector3(b.x, 0, b.z), q, new THREE.Vector3(scale, scale, scale));
      scene.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        const mat = Array.isArray(m.material) ? m.material[0]! : m.material;
        const key = mat.name || mat.uuid;
        const g = m.geometry.clone();
        g.applyMatrix4(m.matrixWorld);
        g.applyMatrix4(place);
        // mergeGeometries needs identical attribute sets: keep position/normal/uv only
        for (const attr of Object.keys(g.attributes)) {
          if (!["position", "normal", "uv"].includes(attr)) g.deleteAttribute(attr);
        }
        if (!g.attributes.uv) {
          g.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(g.attributes.position!.count * 2), 2));
        }
        const gi = g.index ? g.toNonIndexed() : g;
        if (!byName.has(key)) byName.set(key, { mat, geos: [] });
        byName.get(key)!.geos.push(gi);
      });
    }
    return [...byName.values()].map(({ mat, geos }) => ({ mat, geo: mergeGeometries(geos)! }));
  }, [buildings, gltfs, models, scale]);

  return (
    <group name="merged-block">
      {parts.map((p, i) => <mesh key={i} geometry={p.geo} material={p.mat} />)}
    </group>
  );
}
