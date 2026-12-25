"use client";
/**
 * ItemArt.tsx — Phase 2.5 canvas-drawn locker art (replaces OS emojis).
 * One small 2D canvas per card, drawn once; zero image downloads.
 */
import { useEffect, useRef } from "react";

const RARITY_BG: Record<string, [string, string]> = {
  legendary: ["#5a3d06", "#1a1204"],
  rare: ["#0b4a5c", "#071820"],
  common: ["#3a4150", "#171a22"],
};

function crown(ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number, gold = "#f4c542") {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.shadowColor = "rgba(255,200,60,0.9)"; ctx.shadowBlur = 18;
  ctx.fillStyle = gold;
  ctx.beginPath();
  ctx.moveTo(-40 * s, 22 * s); ctx.lineTo(-44 * s, -18 * s); ctx.lineTo(-22 * s, 2 * s); ctx.lineTo(0, -30 * s);
  ctx.lineTo(22 * s, 2 * s); ctx.lineTo(44 * s, -18 * s); ctx.lineTo(40 * s, 22 * s); ctx.closePath(); ctx.fill();
  ctx.shadowBlur = 0;
  ctx.fillStyle = "#c48a12"; ctx.fillRect(-40 * s, 14 * s, 80 * s, 9 * s);
  [["#ff3b6b", -44, -18], ["#3be8ff", 0, -30], ["#ff3b6b", 44, -18]].forEach(([c, x, y]) => {
    ctx.fillStyle = c as string; ctx.beginPath(); ctx.arc((x as number) * s, (y as number) * s, 6 * s, 0, Math.PI * 2); ctx.fill();
  });
  ctx.restore();
}

function avatar(ctx: CanvasRenderingContext2D, cx: number, cy: number, jacket: string, helmet = false) {
  ctx.save(); ctx.translate(cx, cy + (helmet ? 2 : 0)); if (helmet) ctx.scale(0.86, 0.86);
  ctx.fillStyle = "#2d3a5a"; ctx.fillRect(-18, 18, 15, 28); ctx.fillRect(3, 18, 15, 28);
  ctx.fillStyle = jacket; ctx.fillRect(-22, -14, 44, 34); ctx.fillRect(-35, -12, 12, 30); ctx.fillRect(23, -12, 12, 30);
  ctx.fillStyle = "#f4f4f4"; ctx.fillRect(-6, -12, 12, 30);
  if (helmet) {
    ctx.fillStyle = "#c8691e"; ctx.fillRect(-17, -46, 34, 32);
    ctx.fillStyle = "#120a04"; ctx.fillRect(-12, -32, 24, 4);
    ctx.fillStyle = "#e2342b"; ctx.beginPath(); ctx.moveTo(-5, -46); ctx.lineTo(0, -62); ctx.lineTo(5, -46); ctx.fill();
  } else {
    ctx.fillStyle = "#f2c9a0"; ctx.fillRect(-14, -42, 28, 27);
    ctx.fillStyle = "#3a2416"; ctx.fillRect(-15, -46, 30, 8);
    ctx.fillStyle = "#141414"; ctx.fillRect(-8, -34, 4, 6); ctx.fillRect(4, -34, 4, 6);
  }
  ctx.restore();
}

function knightPiece(ctx: CanvasRenderingContext2D, cx: number, cy: number, fill: string) {
  ctx.save(); ctx.translate(cx, cy);
  ctx.fillStyle = fill; ctx.strokeStyle = "rgba(0,0,0,0.35)"; ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(-24, 40); ctx.lineTo(24, 40); ctx.lineTo(20, 28); ctx.lineTo(12, 26); ctx.lineTo(16, -4);
  ctx.lineTo(4, -30); ctx.lineTo(-6, -38); ctx.lineTo(-8, -30); ctx.lineTo(-26, -14); ctx.lineTo(-24, -4);
  ctx.lineTo(-8, -8); ctx.lineTo(-16, 26); ctx.lineTo(-20, 28); ctx.closePath(); ctx.fill(); ctx.stroke();
  ctx.fillStyle = "#141414"; ctx.beginPath(); ctx.arc(-4, -22, 3, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
}

function bookshelf(ctx: CanvasRenderingContext2D, cx: number, cy: number) {
  ctx.save(); ctx.translate(cx, cy);
  ctx.fillStyle = "#6b3f22"; ctx.fillRect(-40, -38, 80, 78);
  ctx.fillStyle = "#3d2414"; ctx.fillRect(-34, -32, 68, 30); ctx.fillRect(-34, 4, 68, 30);
  const cols = ["#e2342b", "#0279EE", "#E9ED4C", "#75A025", "#FD9BED", "#FF9400"];
  for (let i = 0; i < 9; i++) {
    ctx.fillStyle = cols[i % cols.length]!; ctx.fillRect(-32 + i * 7.4, -30 + (i % 3) * 3, 6, 28 - (i % 3) * 3);
    ctx.fillStyle = cols[(i + 2) % cols.length]!; ctx.fillRect(-32 + i * 7.4, 6 + (i % 2) * 4, 6, 28 - (i % 2) * 4);
  }
  ctx.restore();
}

function ggBubble(ctx: CanvasRenderingContext2D, cx: number, cy: number) {
  ctx.save(); ctx.translate(cx, cy);
  ctx.fillStyle = "#ffffff";
  ctx.beginPath(); ctx.roundRect(-46, -30, 92, 52, 18); ctx.fill();
  ctx.beginPath(); ctx.moveTo(-14, 20); ctx.lineTo(-26, 38); ctx.lineTo(2, 22); ctx.fill();
  ctx.fillStyle = "#0279EE"; ctx.font = "bold 34px 'Liberation Sans', sans-serif";
  ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText("GG!", 0, -3);
  ctx.restore();
}

function throne(ctx: CanvasRenderingContext2D, cx: number, cy: number) {
  ctx.save(); ctx.translate(cx, cy + 8); ctx.scale(0.78, 0.78);
  ctx.shadowColor = "rgba(180,60,255,0.8)"; ctx.shadowBlur = 16;
  ctx.fillStyle = "#6a1fb0"; ctx.fillRect(-26, -44, 52, 60);
  ctx.shadowBlur = 0;
  ctx.fillStyle = "#f4c542"; ctx.fillRect(-36, 10, 72, 12); ctx.fillRect(-36, 22, 10, 22); ctx.fillRect(26, 22, 10, 22);
  ctx.fillStyle = "#3be82a";
  [[-26, -50], [0, -58], [26, -50]].forEach(([x, y]) => {
    ctx.beginPath(); ctx.moveTo(x! - 8, y! + 10); ctx.lineTo(x!, y! - 8); ctx.lineTo(x! + 8, y! + 10); ctx.fill();
  });
  ctx.restore();
}

export function ItemArt({ itemKey, category, rarity }: { itemKey: string; category: string; rarity: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    const W = c.width, H = c.height;
    const [a, b] = RARITY_BG[rarity] ?? RARITY_BG.common!;
    const g = ctx.createRadialGradient(W / 2, H / 2, 8, W / 2, H / 2, W * 0.6);
    g.addColorStop(0, a); g.addColorStop(1, b);
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    // light rays
    ctx.save(); ctx.globalAlpha = 0.08; ctx.fillStyle = "#ffffff";
    for (let i = 0; i < 8; i++) {
      ctx.beginPath(); ctx.moveTo(W / 2, H / 2);
      const t0 = (i / 8) * Math.PI * 2, t1 = t0 + 0.18;
      ctx.lineTo(W / 2 + Math.cos(t0) * W, H / 2 + Math.sin(t0) * W);
      ctx.lineTo(W / 2 + Math.cos(t1) * W, H / 2 + Math.sin(t1) * W); ctx.fill();
    }
    ctx.restore();
    const cx = W / 2, cy = H / 2 + 4;
    if (itemKey === "avatar_dragon_throne") throne(ctx, cx, cy);
    else if (category === "avatar_item") crown(ctx, cx, cy, 1.1);
    else if (category === "skin") avatar(ctx, cx, cy + 6, itemKey.includes("neon") ? "#39FF14" : itemKey.includes("copper") ? "#c8691e" : "#FD9BED", itemKey.includes("knight"));
    else if (category === "army_set") { knightPiece(ctx, cx - 18, cy, "#d9a066"); knightPiece(ctx, cx + 22, cy + 4, "#75A025"); }
    else if (category === "clubhouse_upgrade") bookshelf(ctx, cx, cy);
    else if (category === "emote") ggBubble(ctx, cx, cy);
    else crown(ctx, cx, cy, 0.9, "#9aa3ad");
  }, [itemKey, category, rarity]);
  return <canvas ref={ref} width={240} height={110} style={{ width: "100%", height: 110, display: "block", borderRadius: 8 }} />;
}
