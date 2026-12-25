"use client";

/**
 * SubwayStairs.tsx — Phase 4B second-zone portal (the-lost-storm pattern:
 * data-driven portal; slop-newyork MTA subway-entrance look). A small MTA
 * stairwell with railing + lamp sign. Walk-up proximity + "E" navigates to
 * the sibling zone (full WebGL dispose via route change — SceneCanvas lock
 * guarantees a single context).
 */
import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";

export const SUBWAY_STAIRS_SIGN = "#E9ED4C";

/** Canvas-texture sign sprite (BossNameplate pattern — NO troika workers:
 * blob-worker creation violates the strict CSP; canvas textures need none). */
export function SignSprite({ text, color = "#ffe066", position, width = 3.4, height = 0.55, fontSize = 44 }:
  { text: string; color?: string; position: [number, number, number]; width?: number; height?: number; fontSize?: number }) {
  const tex = useMemo(() => {
    const c = document.createElement("canvas");
    c.width = 1024; c.height = 160;
    const ctx = c.getContext("2d")!;
    ctx.fillStyle = "rgba(8,10,20,0.82)";
    ctx.beginPath(); ctx.roundRect(4, 4, 1016, 152, 24); ctx.fill();
    ctx.strokeStyle = color; ctx.lineWidth = 6; ctx.stroke();
    ctx.fillStyle = color;
    let fs = fontSize;
    ctx.font = `bold ${fs}px 'Liberation Sans', sans-serif`;
    while (ctx.measureText(text).width > 940 && fs > 24) {
      fs -= 2; ctx.font = `bold ${fs}px 'Liberation Sans', sans-serif`;
    }
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText(text, 512, 82);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }, [text, color, fontSize]);
  return (
    <sprite position={position} scale={[width, height, 1]} renderOrder={6}>
      <spriteMaterial map={tex} transparent depthWrite={false} fog={false} toneMapped={false} />
    </sprite>
  );
}

export function SubwayStairs({
  position, rotation = 0, label, onEnter, onNearChange,
}: {
  position: [number, number, number];
  rotation?: number;
  label: string;                       // e.g. "Uptown — Bryant Park"
  onEnter: () => void;
  /** Phase 4C: lets the scene HUD render a tappable "Ride" button beside press-E */
  onNearChange?: (near: boolean) => void;
}) {
  const railGeo = useMemo(() => {
    const g = new THREE.BoxGeometry(2.6, 0.06, 0.06);
    return g;
  }, []);
  return (
    <group position={position} rotation={[0, rotation, 0]}>
      {/* stairwell pit */}
      <mesh position={[0, -0.55, 0]} receiveShadow>
        <boxGeometry args={[2.4, 0.1, 2.2]} />
        <meshStandardMaterial color="#20242c" />
      </mesh>
      {[-0.8, -0.45, -0.1].map((z, i) => (
        <mesh key={i} position={[0, -0.42 + i * 0.32, z]} castShadow>
          <boxGeometry args={[2.2, 0.14, 0.4]} />
          <meshStandardMaterial color="#3c4350" />
        </mesh>
      ))}
      {/* railings */}
      {[-1.15, 1.15].map((x, i) => (
        <mesh key={i} position={[x, 0.15, 0.5]} geometry={railGeo} rotation={[Math.PI / 2, 0, 0]}>
          <meshStandardMaterial color="#8b949e" metalness={0.7} roughness={0.3} />
        </mesh>
      ))}
      {/* MTA sign post + globe lamp */}
      <mesh position={[1.5, 0.9, 0.9]} castShadow>
        <cylinderGeometry args={[0.045, 0.045, 1.8, 8]} />
        <meshStandardMaterial color="#0279EE" />
      </mesh>
      <mesh position={[1.5, 1.95, 0.9]} castShadow>
        <sphereGeometry args={[0.16, 12, 12]} />
        <meshStandardMaterial color={SUBWAY_STAIRS_SIGN} emissive={SUBWAY_STAIRS_SIGN} emissiveIntensity={0.8} />
      </mesh>
      <SignSprite text={label} position={[0, 2.25, 0.4]} />
      <ProximityPad onEnter={onEnter} onNearChange={onNearChange} />
    </group>
  );
}


/** invisible proximity pad: HUD tick pattern (not per-frame React state) */
function ProximityPad({ onEnter, onNearChange }: { onEnter: () => void; onNearChange?: (near: boolean) => void }) {
  const [near, setNear] = useState(false);
  useEffect(() => { onNearChange?.(near); }, [near, onNearChange]);
  const ref = useRef<THREE.Mesh>(null);
  useEffect(() => {
    const t = setInterval(() => {
      // proximity is driven by the parent scene via a global walker position
      const w = (window as unknown as { __noviceWalkerPos?: { x: number; z: number } }).__noviceWalkerPos;
      if (!w || !ref.current) return;
      const wp = new THREE.Vector3();
      ref.current.getWorldPosition(wp);
      const d = Math.hypot(w.x - wp.x, w.z - wp.z);
      const n = d < 2.6;
      setNear((prev) => (prev !== n ? n : prev));
    }, 200);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    if (!near) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "e" || e.key === "E") onEnter(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [near, onEnter]);
  return (
    <>
      <mesh ref={ref} position={[0, 0.02, 0.2]} visible={false}>
        <boxGeometry args={[3.4, 0.04, 3.4]} />
      </mesh>
      {near && <SignSprite text="press E" color="#3be8ff" position={[0, 1.6, 0.6]} width={1.6} height={0.4} fontSize={56} />}
    </>
  );
}
