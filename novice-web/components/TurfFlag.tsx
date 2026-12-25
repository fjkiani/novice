"use client";
/**
 * TurfFlag.tsx — live Crew Turf Flag: pole + banner whose color comes from
 * turf_zones.controlling_crew_id via FastAPI (grand-tech-auto-sf claim loop,
 * re-authored for parent-gated crews). Polls every 5s; neutral gray when no
 * crew controls the park.
 */
import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { useFrame } from "@react-three/fiber";
import { GlowSprite } from "./world/WorldKit";
import { getBeamTexture } from "./world/proceduralTextures";

const CREW_COLORS = ["#0279EE", "#FD9BED", "#E9ED4C", "#FF9400", "#75A025"];

export function TurfFlag({
  zoneId, apiUrl, position = [8, 0, -6],
}: { zoneId: string; apiUrl: string; position?: [number, number, number] }) {
  const banner = useRef<THREE.Group>(null);
  const beam = useRef<THREE.MeshBasicMaterial>(null);
  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    if (banner.current) banner.current.rotation.y = Math.sin(t * 2.2) * 0.18;
    if (beam.current) beam.current.opacity = 0.45 + Math.sin(t * 2.5) * 0.12;
  });
  const [crew, setCrew] = useState<string | null>(null);
  const [crewId, setCrewId] = useState<string | null>(null);
  const [zoneName, setZoneName] = useState("");

  useEffect(() => {
    let alive = true;
    const poll = async () => {
      try {
        const res = await fetch(`${apiUrl}/api/turf/zone/${zoneId}`, { signal: AbortSignal.timeout(3000) });
        if (!res.ok) return;
        const body = (await res.json()) as {
          controlling_crew: string | null; controlling_crew_id: string | null; zone_name: string;
        };
        if (!alive) return;
        setCrew(body.controlling_crew);
        setCrewId(body.controlling_crew_id);
        setZoneName(body.zone_name);
      } catch { /* flag keeps last state on transient errors */ }
    };
    void poll();
    const t = setInterval(poll, 5000);
    return () => { alive = false; clearInterval(t); };
  }, [zoneId, apiUrl]);

  const color = !crew || !crewId
    ? "#8a8a8a"
    : CREW_COLORS[parseInt(crewId.replace(/\D/g, "").slice(-4), 10) % CREW_COLORS.length] ?? "#8a8a8a";

  // glowing beacon: neutral flags still glow (warm white) so the objective reads
  const glow = !crew || !crewId ? "#fff1c8" : color;
  return (
    <group position={position}>
      {/* stone plinth */}
      <mesh position={[0, 0.25, 0]} castShadow receiveShadow>
        <cylinderGeometry args={[0.7, 0.85, 0.5, 12]} />
        <meshStandardMaterial color="#b9b2a4" roughness={0.8} />
      </mesh>
      {/* emissive beacon pole */}
      <mesh position={[0, 3.6, 0]} castShadow>
        <cylinderGeometry args={[0.08, 0.1, 6.4, 10]} />
        <meshStandardMaterial color="#e8e2d2" emissive={glow} emissiveIntensity={0.6} metalness={0.4} roughness={0.4} />
      </mesh>
      <group ref={banner} position={[0, 5.9, 0]}>
        <mesh position={[1.1, 0, 0]} castShadow>
          <boxGeometry args={[2.2, 1.3, 0.05]} />
          <meshStandardMaterial color={color} emissive={color} emissiveIntensity={0.9} toneMapped={false} />
        </mesh>
      </group>
      <mesh position={[0, 6.95, 0]}>
        <sphereGeometry args={[0.18, 12, 10]} />
        <meshBasicMaterial color="#ffe066" toneMapped={false} />
      </mesh>
      <GlowSprite position={[0, 6.95, 0]} color="#ffe066" size={1.8} />
      <GlowSprite position={[1.1, 5.9, 0.1]} color={glow} size={3.4} opacity={0.55} />
      {/* light column */}
      <mesh position={[0, 4.5, 0]} renderOrder={4}>
        <cylinderGeometry args={[0.9, 0.9, 9, 20, 1, true]} />
        <meshBasicMaterial ref={beam} color={glow} map={getBeamTexture()} transparent opacity={0.45}
          side={THREE.DoubleSide} blending={THREE.AdditiveBlending} depthWrite={false} toneMapped={false} />
      </mesh>
      <mesh position={[0, 0.52, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[0.95, 1.25, 32]} />
        <meshBasicMaterial color={glow} transparent opacity={0.8} blending={THREE.AdditiveBlending} depthWrite={false} toneMapped={false} />
      </mesh>
    </group>
  );
}
