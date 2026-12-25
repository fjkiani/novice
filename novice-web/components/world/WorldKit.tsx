"use client";
/**
 * WorldKit.tsx — Phase 2.5 shared look kit for /house and /table:
 * sunset gradient sky dome, warm fog, low sun with soft PCF shadows +
 * hemisphere fill, emissive street lamps with additive glow sprites,
 * instanced distant skyline with lit windows. All procedural.
 */
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { useFrame, useThree } from "@react-three/fiber";
import { getGlowTexture, makeWindowTexture, mulberry32 } from "./proceduralTextures";

export const SUNSET = {
  top: "#26306b",
  mid: "#c76b8f",
  horizon: "#ffb06a",
  fog: "#e8a27e",
  sun: "#ffd9a0",
};

const SKY_VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vDir = w.xyz - cameraPosition;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;
const SKY_FRAG = /* glsl */ `
uniform vec3 uTop; uniform vec3 uMid; uniform vec3 uHorizon; uniform vec3 uSun; uniform vec3 uSunDir;
varying vec3 vDir;
void main() {
  vec3 d = normalize(vDir);
  float h = d.y;
  vec3 c = mix(uHorizon, uMid, smoothstep(0.0, 0.22, h));
  c = mix(c, uTop, smoothstep(0.22, 0.75, h));
  c = mix(uHorizon * 0.92, c, smoothstep(-0.04, 0.02, h));
  float s = max(dot(d, normalize(uSunDir)), 0.0);
  c += uSun * (pow(s, 900.0) * 2.0 + pow(s, 24.0) * 0.45 + pow(s, 4.0) * 0.12);
  gl_FragColor = vec4(c, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

/** Camera-centred gradient dome; ignores fog, never writes depth. */
export function SkyDome({ sunDir = [-0.75, 0.1, -0.65] as [number, number, number] }) {
  const ref = useRef<THREE.Mesh>(null);
  const { camera } = useThree();
  const mat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: SKY_VERT,
        fragmentShader: SKY_FRAG,
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
        uniforms: {
          uTop: { value: new THREE.Color(SUNSET.top) },
          uMid: { value: new THREE.Color(SUNSET.mid) },
          uHorizon: { value: new THREE.Color(SUNSET.horizon) },
          uSun: { value: new THREE.Color(SUNSET.sun) },
          uSunDir: { value: new THREE.Vector3(...sunDir) },
        },
      }),
    [sunDir]
  );
  useFrame(() => {
    ref.current?.position.copy(camera.position);
  });
  return (
    <mesh ref={ref} material={mat} renderOrder={-10} frustumCulled={false}>
      <sphereGeometry args={[420, 32, 16]} />
    </mesh>
  );
}

/**
 * Low warm sun (one shadow-casting directional light, 1024 map) + sky/ground
 * hemisphere fill + a faint ambient so shadowed faces never go black.
 */
export function SunsetLighting({
  target = [0, 0, 0] as [number, number, number],
  extent = 24,
  sunPos = [-16, 18, 12] as [number, number, number],
}) {
  const light = useRef<THREE.DirectionalLight>(null);
  const tgt = useMemo(() => {
    const o = new THREE.Object3D();
    o.position.set(...target);
    return o;
  }, [target]);
  return (
    <>
      <hemisphereLight args={["#ffd7b0", "#3d5a3a", 0.9]} />
      <ambientLight intensity={0.22} color="#ffe2c8" />
      <primitive object={tgt} />
      <directionalLight
        ref={light}
        position={[target[0] + sunPos[0], sunPos[1], target[2] + sunPos[2]]}
        intensity={2.1}
        color="#ffcf9a"
        castShadow
        target={tgt}
        shadow-mapSize-width={1024}
        shadow-mapSize-height={1024}
        shadow-camera-left={-extent}
        shadow-camera-right={extent}
        shadow-camera-top={extent}
        shadow-camera-bottom={-extent}
        shadow-camera-near={1}
        shadow-camera-far={90}
        shadow-bias={-0.0006}
        shadow-normalBias={0.03}
      />
    </>
  );
}

/** Additive halo sprite (cheap bloom stand-in, no post-processing). */
export function GlowSprite({
  position, color = "#ffd38a", size = 1.6, opacity = 0.9,
}: { position: [number, number, number]; color?: string; size?: number; opacity?: number }) {
  const tex = getGlowTexture();
  return (
    <sprite position={position} scale={[size, size, 1]} renderOrder={5}>
      <spriteMaterial map={tex} color={color} transparent opacity={opacity}
        blending={THREE.AdditiveBlending} depthWrite={false} fog={false} toneMapped={false} />
    </sprite>
  );
}

/** Cast-iron park lamp: pole + emissive globe + glow halo (+ optional light). */
export function Lamp({ x, z, light = false, height = 3.6 }: { x: number; z: number; light?: boolean; height?: number }) {
  return (
    <group position={[x, 0, z]}>
      <mesh position={[0, 0.15, 0]}>
        <cylinderGeometry args={[0.2, 0.26, 0.3, 10]} />
        <meshStandardMaterial color="#1f2a24" metalness={0.5} roughness={0.5} />
      </mesh>
      <mesh position={[0, height / 2, 0]}>
        <cylinderGeometry args={[0.06, 0.09, height, 8]} />
        <meshStandardMaterial color="#1f2a24" metalness={0.5} roughness={0.5} />
      </mesh>
      <mesh position={[0, height + 0.22, 0]}>
        <sphereGeometry args={[0.24, 14, 10]} />
        <meshStandardMaterial color="#fff1c8" emissive="#ffcf7a" emissiveIntensity={3} toneMapped={false} />
      </mesh>
      <mesh position={[0, height + 0.5, 0]}>
        <coneGeometry args={[0.22, 0.2, 8]} />
        <meshStandardMaterial color="#1f2a24" />
      </mesh>
      <GlowSprite position={[0, height + 0.22, 0]} size={2.2} opacity={0.85} />
      {light && <pointLight position={[0, height, 0]} color="#ffc070" intensity={6} distance={9} decay={2} />}
    </group>
  );
}

/**
 * Phase 4A instanced lamp row: ONE InstancedMesh per part for ALL lamps
 * (4 draw calls instead of 4 x lamps) + one additive GlowSprite per lamp
 * (sprites cannot instance) + the two lit point lights. Identical look.
 */
export function Lamps({ items, height = 3.6 }: { items: Array<[number, number, boolean]>; height?: number }) {
  const n = items.length;
  const refs = useRef<Array<THREE.InstancedMesh | null>>([]);
  const mats = useMemo(() => ({
    iron: new THREE.MeshStandardMaterial({ color: "#1f2a24", metalness: 0.5, roughness: 0.5 }),
    globe: new THREE.MeshStandardMaterial({ color: "#fff1c8", emissive: "#ffcf7a", emissiveIntensity: 3, toneMapped: false }),
  }), []);
  const parts = useMemo(() => ([
    { geo: new THREE.CylinderGeometry(0.2, 0.26, 0.3, 10), pos: [0, 0.15, 0], mat: mats.iron },
    { geo: new THREE.CylinderGeometry(0.06, 0.09, height, 8), pos: [0, height / 2, 0], mat: mats.iron },
    { geo: new THREE.SphereGeometry(0.24, 14, 10), pos: [0, height + 0.22, 0], mat: mats.globe },
    { geo: new THREE.ConeGeometry(0.22, 0.2, 8), pos: [0, height + 0.5, 0], mat: mats.iron },
  ]), [mats, height]);
  useEffect(() => {
    parts.forEach((_, pi) => {
      const m = refs.current[pi];
      if (!m) return;
      items.forEach(([x, z], ii) => {
        m.setMatrixAt(ii, new THREE.Matrix4().makeTranslation(x, 0, z));
      });
      m.instanceMatrix.needsUpdate = true;
      m.computeBoundingSphere();
    });
  }, [items, parts]);
  return (
    <>
      {parts.map((p, pi) => (
        <instancedMesh key={pi} args={[p.geo, p.mat, n]} ref={(m) => { refs.current[pi] = m; }} castShadow={pi === 1}>
        </instancedMesh>
      ))}
      {items.map(([x, z, lit], i) => (
        <group key={`g${i}`}>
          <GlowSprite position={[x, height + 0.22, z]} size={2.2} opacity={0.85} />
          {lit && <pointLight position={[x, height, z]} color="#ffc070" intensity={6} distance={9} decay={2} />}
        </group>
      ))}
    </>
  );
}

/**
 * Distant Manhattan skyline: 3 InstancedMeshes (short / mid / tall towers),
 * each sharing one lit-window texture → 3 draw calls for ~70 towers.
 */
export function Skyline({ radiusMin = 70, radiusMax = 110, count = 72, arc = [-Math.PI, Math.PI] as [number, number] }) {
  const groups = useMemo(() => {
    const rnd = mulberry32(99);
    const classes = [
      { h: [10, 18], tex: makeWindowTexture(5, 5, 8), items: [] as THREE.Matrix4[] },
      { h: [18, 30], tex: makeWindowTexture(6, 6, 14), items: [] as THREE.Matrix4[] },
      { h: [32, 52], tex: makeWindowTexture(8, 6, 24), items: [] as THREE.Matrix4[] },
    ];
    for (let i = 0; i < count; i++) {
      const a = arc[0] + (arc[1] - arc[0]) * (i / count) + (rnd() - 0.5) * 0.06;
      const r = radiusMin + rnd() * (radiusMax - radiusMin);
      const cls = classes[rnd() < 0.35 ? 0 : rnd() < 0.65 ? 1 : 2]!;
      const h = cls.h[0]! + rnd() * (cls.h[1]! - cls.h[0]!);
      const w = 8 + rnd() * 8;
      const m = new THREE.Matrix4().compose(
        new THREE.Vector3(Math.sin(a) * r, h / 2, -Math.cos(a) * r),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(0, -a, 0)),
        new THREE.Vector3(w, h, w * 0.8)
      );
      cls.items.push(m);
    }
    return classes;
  }, [radiusMin, radiusMax, count, arc]);

  return (
    <>
      {groups.map((g, gi) => (
        <instancedMesh
          key={gi}
          args={[undefined, undefined, g.items.length]}
          ref={(m) => {
            if (!m) return;
            g.items.forEach((mat, i) => m.setMatrixAt(i, mat));
            m.instanceMatrix.needsUpdate = true;
            m.computeBoundingSphere();
          }}
        >
          <boxGeometry args={[1, 1, 1]} />
          <meshStandardMaterial map={g.tex} emissiveMap={g.tex} emissive="#ffffff" emissiveIntensity={0.85} color="#8a8fa8" roughness={0.8} />
        </instancedMesh>
      ))}
    </>
  );
}
