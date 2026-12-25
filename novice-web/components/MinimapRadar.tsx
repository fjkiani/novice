"use client";
/**
 * MinimapRadar.tsx — GTA-style round radar HUD, re-authored from
 * midnight-grid's drawMap (MIT): north-up block map, buildings as footprints,
 * peers as dots, boss as a pulsing marker, player heading arrow at center.
 */
import { useEffect, useRef } from "react";

const WORLD_HALF = 34; // radar covers the park, road ring and the building rows

export interface RadarBuilding { model: string; x: number; z: number; rot: number; }

export function MinimapRadar({
  playerRef, headingRef, buildings, peers, boss, tables, flag,
}: {
  playerRef: React.MutableRefObject<{ x: number; z: number }>;
  headingRef: React.MutableRefObject<number>;
  buildings: RadarBuilding[];
  peers: Array<{ x: number; z: number }>;
  boss: { x: number; z: number };
  tables: Array<{ x: number; z: number; label: string }>;
  flag?: { x: number; z: number };
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    let raf = 0;
    const draw = () => {
      const canvas = canvasRef.current;
      if (canvas) {
        const ctx = canvas.getContext("2d");
        if (ctx) {
          const S = canvas.width;
          const R = S / 2;
          const toRadar = (wx: number, wz: number): [number, number] => [
            R + (wx / WORLD_HALF) * (R - 4),
            R + (wz / WORLD_HALF) * (R - 4),
          ];
          ctx.clearRect(0, 0, S, S);
          // background disc
          ctx.beginPath(); ctx.arc(R, R, R - 2, 0, Math.PI * 2);
          ctx.fillStyle = "rgba(16,20,24,0.82)"; ctx.fill();
          ctx.strokeStyle = "#ECE9E2"; ctx.lineWidth = 2; ctx.stroke();
          // park bounds
          const [px0, pz0] = toRadar(-18.8, -18.8);
          const [px1, pz1] = toRadar(18.8, 18.8);
          ctx.strokeStyle = "rgba(236,233,226,0.35)";
          ctx.strokeRect(px0, pz0, px1 - px0, pz1 - pz0);
          // building footprints
          ctx.fillStyle = "rgba(233,237,76,0.55)";
          for (const b of buildings) {
            const [bx, bz] = toRadar(b.x, b.z);
            ctx.fillRect(bx - 3, bz - 3, 6, 6);
          }
          // tables
          for (const t of tables) {
            const [tx, tz] = toRadar(t.x, t.z);
            ctx.fillStyle = t.label === "boss" ? "#FD9BED" : "#0279EE";
            ctx.beginPath(); ctx.arc(tx, tz, 3, 0, Math.PI * 2); ctx.fill();
          }
          // boss pulse
          const [bx2, bz2] = toRadar(boss.x, boss.z);
          ctx.strokeStyle = "#FD9BED";
          ctx.beginPath();
          ctx.arc(bx2, bz2, 5 + Math.sin(Date.now() / 250) * 2, 0, Math.PI * 2);
          ctx.stroke();
          // peers
          ctx.fillStyle = "#75A025";
          for (const p of peers) {
            const [ax, az] = toRadar(p.x, p.z);
            ctx.beginPath(); ctx.arc(ax, az, 2.4, 0, Math.PI * 2); ctx.fill();
          }
          // turf flag
          if (flag) {
            const [fx, fz] = toRadar(flag.x, flag.z);
            ctx.fillStyle = "#E9ED4C";
            ctx.fillRect(fx - 1, fz - 7, 2, 8);
            ctx.fillRect(fx, fz - 7, 6, 4);
          }
          // player arrow (center-ish, tracks real position)
          const [mx, mz] = toRadar(playerRef.current.x, playerRef.current.z);
          const a = headingRef.current;
          ctx.save();
          ctx.translate(mx, mz);
          ctx.rotate(-a);
          ctx.fillStyle = "#0279EE";
          ctx.beginPath();
          ctx.moveTo(0, -6); ctx.lineTo(4, 5); ctx.lineTo(-4, 5);
          ctx.closePath(); ctx.fill();
          ctx.restore();
        }
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [buildings, peers, boss, tables, flag, playerRef, headingRef]);

  return (
    <canvas
      ref={canvasRef}
      data-testid="minimap"
      width={140}
      height={140}
      style={{
        position: "absolute", right: 12, bottom: 12, width: 140, height: 140, zIndex: 20,
        boxShadow: "0 0 0 3px rgba(8,10,20,0.6), 0 4px 14px rgba(0,0,0,0.5)",
        borderRadius: "50%", pointerEvents: "none",
      }}
    />
  );
}
