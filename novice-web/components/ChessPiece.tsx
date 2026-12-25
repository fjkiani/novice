"use client";
/**
 * ChessPiece.tsx — procedural battle-chess figures (zero external meshes).
 * Fork note: rork-medieval-3d-chess loads rigged GLBs from r2-pub.rork.com
 * (unstated license). This fork replaces ALL remote figures with in-code
 * geometry; see assets/CREDITS.md.
 *
 * Phase 2.5: high-contrast ivory / glossy onyx, per-kind crowns (king cross,
 * queen coronet, rook crenels, knight head, bishop mitre), shadow casting, and
 * an arc-lift move animation (mechanic re-authored from
 * rork-medieval-3d-chess, MIT code only — no r2-pub assets).
 */
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { useFrame } from "@react-three/fiber";

export type PieceKind = "p" | "n" | "b" | "r" | "q" | "k";

const IVORY = "#fbf4e2";
const ONYX = "#17161c";

function LatheProfile(kind: PieceKind): THREE.Vector2[] {
  const pts: Record<PieceKind, number[][]> = {
    p: [[0, 0], [0.3, 0], [0.3, 0.07], [0.22, 0.12], [0.1, 0.36], [0.17, 0.42], [0.09, 0.47]],
    n: [[0, 0], [0.32, 0], [0.32, 0.08], [0.24, 0.14], [0.15, 0.4], [0.2, 0.46], [0.12, 0.5]],
    b: [[0, 0], [0.31, 0], [0.31, 0.08], [0.22, 0.14], [0.1, 0.52], [0.19, 0.58], [0.1, 0.62]],
    r: [[0, 0], [0.33, 0], [0.33, 0.08], [0.25, 0.14], [0.19, 0.5], [0.27, 0.56], [0.27, 0.72], [0, 0.72]],
    q: [[0, 0], [0.34, 0], [0.34, 0.08], [0.25, 0.15], [0.11, 0.62], [0.24, 0.72], [0.18, 0.8], [0, 0.8]],
    k: [[0, 0], [0.34, 0], [0.34, 0.08], [0.26, 0.15], [0.12, 0.66], [0.25, 0.76], [0.2, 0.86], [0, 0.86]],
  };
  return pts[kind].map(([x, y]) => new THREE.Vector2(x!, y!));
}

export interface PieceArc { fx: number; fz: number; start: number }

export function ChessPiece({
  kind, isWhite, position, arc,
}: { kind: PieceKind; isWhite: boolean; position: [number, number, number]; arc?: PieceArc }) {
  const profile = useMemo(() => LatheProfile(kind), [kind]);
  const g = useRef<THREE.Group>(null);
  const anim = useRef<PieceArc | null>(null);
  useEffect(() => {
    if (arc && performance.now() - arc.start < 650) anim.current = arc;
  }, [arc?.start]); // eslint-disable-line react-hooks/exhaustive-deps

  useFrame(() => {
    const grp = g.current;
    if (!grp) return;
    const a = anim.current;
    if (!a) { grp.position.set(position[0], position[1], position[2]); return; }
    const t = Math.min(1, (performance.now() - a.start) / 480);
    const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
    grp.position.set(
      a.fx + (position[0] - a.fx) * e,
      position[1] + Math.sin(Math.PI * t) * 1.1,
      a.fz + (position[2] - a.fz) * e
    );
    if (t >= 1) anim.current = null;
  });

  const mat = isWhite
    ? <meshStandardMaterial color={IVORY} roughness={0.38} metalness={0.02} />
    : <meshStandardMaterial color={ONYX} roughness={0.16} metalness={0.35} emissive="#241d3a" emissiveIntensity={0.25} />;
  const top = profile[profile.length - 1]!.y;
  return (
    <group ref={g} position={position} rotation={[0, isWhite ? Math.PI : 0, 0]}>
      <mesh castShadow>
        <latheGeometry args={[profile, 24]} />
        {mat}
      </mesh>
      {kind === "p" && (
        <mesh position={[0, 0.56, 0]} castShadow><sphereGeometry args={[0.13, 16, 12]} />{mat}</mesh>
      )}
      {kind === "b" && (
        <mesh position={[0, 0.78, 0]} scale={[1, 1.35, 1]} castShadow><sphereGeometry args={[0.14, 16, 12]} />{mat}</mesh>
      )}
      {kind === "n" && (
        <group position={[0, 0.5, 0]}>
          <mesh position={[0, 0.2, 0]} rotation={[0.35, 0, 0]} castShadow><boxGeometry args={[0.22, 0.46, 0.3]} />{mat}</mesh>
          <mesh position={[0, 0.34, 0.2]} rotation={[0.9, 0, 0]} castShadow><boxGeometry args={[0.2, 0.34, 0.2]} />{mat}</mesh>
          <mesh position={[0, 0.5, -0.04]} castShadow><coneGeometry args={[0.07, 0.16, 4]} />{mat}</mesh>
        </group>
      )}
      {kind === "r" && [0, 1, 2, 3].map((i) => (
        <mesh key={i} position={[Math.sin((i * Math.PI) / 2) * 0.2, top + 0.07, Math.cos((i * Math.PI) / 2) * 0.2]} castShadow>
          <boxGeometry args={[0.12, 0.14, 0.12]} />{mat}
        </mesh>
      ))}
      {kind === "q" && (
        <>
          {[...Array(7).keys()].map((i) => (
            <mesh key={i} position={[Math.sin((i / 7) * Math.PI * 2) * 0.19, top + 0.06, Math.cos((i / 7) * Math.PI * 2) * 0.19]}>
              <sphereGeometry args={[0.05, 8, 6]} />{mat}
            </mesh>
          ))}
          <mesh position={[0, top + 0.1, 0]}><sphereGeometry args={[0.09, 12, 10]} />{mat}</mesh>
        </>
      )}
      {kind === "k" && (
        <group position={[0, top + 0.16, 0]}>
          <mesh castShadow><boxGeometry args={[0.07, 0.3, 0.07]} />{mat}</mesh>
          <mesh position={[0, 0.05, 0]}><boxGeometry args={[0.22, 0.07, 0.07]} />{mat}</mesh>
        </group>
      )}
    </group>
  );
}
