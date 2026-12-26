"use client";

/**
 * ArcadeShell.tsx — Phase 4C themed page shell for every 2D mode: arena
 * background + top bar (Back to Park · live coin balance · mode badge).
 * Coins come from the real /api/player/summary (no client-side math); pass
 * a new `coinsKey` after any server award to refetch.
 */
import { useEffect, useState, type ReactNode } from "react";
import { CoinIcon } from "./Icons";
import { THEMES, type BoardTheme } from "./TacticalBoard";

const BG: Record<BoardTheme, string> = {
  dojo: "radial-gradient(ellipse at 50% -10%, #1f4c80 0%, #0d1830 55%, #070a12 100%)",
  vault: "radial-gradient(ellipse at 50% -10%, #6b4510 0%, #241a08 55%, #0a0805 100%)",
  trap: "radial-gradient(ellipse at 50% -10%, #6e1a28 0%, #2a1010 55%, #0b0607 100%)",
  trainer: "radial-gradient(ellipse at 50% -10%, #4a3590 0%, #171026 55%, #08070f 100%)",
};

export function parkHref(childId: string): string {
  if (typeof window === "undefined") return `/house?childId=${encodeURIComponent(childId)}`;
  const name = new URLSearchParams(window.location.search).get("name");
  const qs = new URLSearchParams({ childId });
  if (name) qs.set("name", name);
  return `/house?${qs}`;
}

export function ArcadeShell({ theme, badge, childId, coinsKey, children, backLabel = "Back to Park", onBack }: {
  theme: BoardTheme; badge: string; childId: string; coinsKey?: unknown; children: ReactNode;
  backLabel?: string; onBack?: () => void;
}) {
  const t = THEMES[theme];
  const [coins, setCoins] = useState<number | null>(null);
  useEffect(() => {
    if (!childId) return;
    let alive = true;
    fetch(`/api/player/summary?child_id=${encodeURIComponent(childId)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((s: { coin_balance?: number } | null) => { if (alive && s && typeof s.coin_balance === "number") setCoins(s.coin_balance); })
      .catch(() => {});
    return () => { alive = false; };
  }, [childId, coinsKey]);

  return (
    <main data-arcade-theme={theme} style={{
      height: "100dvh", overflow: "hidden", background: BG[theme], display: "flex", flexDirection: "column",
      font: "16px 'Liberation Sans', sans-serif", color: "#eef2fb",
      // iOS Safari: keep the nav clear of the top edge / notch area (the
      // reported "clipped top nav" on /missions — iPad Safari rounds the
      // viewport top; without the inset the bar can render under it)
      paddingTop: "env(safe-area-inset-top, 0px)",
      paddingLeft: "env(safe-area-inset-left, 0px)",
      paddingRight: "env(safe-area-inset-right, 0px)",
      boxSizing: "border-box",
    }}>
      <header data-testid="arcade-topbar" style={{
        flex: "0 0 auto", display: "flex", alignItems: "center", justifyContent: "space-between",
        padding: "10px 18px", background: "#0008", borderBottom: `2px solid ${t.glow}66`,
        minHeight: 55,
      }}>
        {onBack
          ? <button data-testid="arcade-back" onClick={onBack} style={backStyle(t.glow)}>&larr; {backLabel}</button>
          : <a data-testid="arcade-back" href={parkHref(childId)} style={backStyle(t.glow)}>&larr; {backLabel}</a>}
        <div data-testid="arcade-badge" style={{
          padding: "6px 16px", borderRadius: 999, background: `${t.glow}22`, border: `2px solid ${t.glow}`,
          color: t.glow, fontWeight: 800, letterSpacing: 1.5, textTransform: "uppercase", fontSize: 14,
        }}>{badge}</div>
        <div data-testid="arcade-coins" style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 800, fontSize: 18, color: "#ffd34d", minWidth: 90, justifyContent: "flex-end" }}>
          <CoinIcon /> {coins === null ? "—" : coins.toLocaleString("en-US")}
        </div>
      </header>
      <div style={{ flex: "1 1 auto", minHeight: 0, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "flex-start", padding: "12px 16px", gap: 10, overflow: "hidden" }}>
        {children}
      </div>
    </main>
  );
}

const backStyle = (glow: string): React.CSSProperties => ({
  padding: "8px 16px", borderRadius: 12, background: "#ffffff14", border: `1.5px solid ${glow}88`,
  color: "#eef2fb", fontWeight: 700, fontSize: 15, textDecoration: "none", cursor: "pointer",
  font: "bold 15px 'Liberation Sans', sans-serif",
});

/** Responsive board size: fits the viewport below the top bar + HUD rows. */
export function useBoardSize(reserved = 260, max = 600, min = 300): number {
  const [size, setSize] = useState(520);
  useEffect(() => {
    const f = () => setSize(Math.max(min, Math.min(max, window.innerHeight - reserved, window.innerWidth - 48)));
    f(); window.addEventListener("resize", f);
    return () => window.removeEventListener("resize", f);
  }, [reserved, max, min]);
  return size;
}
