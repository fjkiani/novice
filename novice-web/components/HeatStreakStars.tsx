"use client";
/**
 * HeatStreakStars.tsx — 1-5 star HUD, re-authored from midnight-grid's
 * wanted-stars (MIT): in Novice the stars are EARNED by beating Street Boss
 * tables (server-authoritative heatStarsByChild), never by misbehaving.
 * Phase 2.5: inline dark translucent pill (placed by the HUD row), glowing
 * gold filled stars, dim outlined empty stars.
 */
export function HeatStreakStars({ stars }: { stars: number }) {
  const n = Math.max(0, Math.min(5, stars));
  return (
    <div
      data-testid="heat-stars"
      aria-label={`heat streak ${n} of 5`}
      style={{
        display: "flex", alignItems: "center", gap: 2, padding: "3px 12px", borderRadius: 999,
        background: "rgba(8,10,20,0.62)", border: "1px solid rgba(255,215,94,0.35)",
        backdropFilter: "blur(4px)", pointerEvents: "none", lineHeight: 1,
      }}
    >
      {[0, 1, 2, 3, 4].map((i) => (
        <span key={i} style={i < n
          ? { color: "#ffd75e", fontSize: 26, textShadow: "0 0 8px rgba(255,200,60,0.95), 0 0 16px rgba(255,150,0,0.6)" }
          : { color: "rgba(255,255,255,0.28)", fontSize: 26 }}>
          {i < n ? "★" : "☆"}
        </span>
      ))}
    </div>
  );
}
