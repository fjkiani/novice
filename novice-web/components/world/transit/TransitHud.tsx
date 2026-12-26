"use client";

/**
 * TransitHud.tsx — DOM overlay for the TransitSystem (render OUTSIDE the Canvas,
 * e.g. sibling of <SceneCanvas> on the corridor page). Pure DOM/SVG: costs zero
 * WebGL draw calls. Shows interaction prompts, station/stop announcements, the
 * turnstile countdown chip and the ride mode badge. The prompt doubles as a
 * touch button (iPad Safari target — no keyboard assumed).
 */
import { TurnstileGate } from "./TurnstileTactic";
import { getTurnstileHandlers, requestTransitInteract, useTransit } from "./transitStore";

export function TransitHud() {
  const t = useTransit();
  // fare-gate tactic: DOM overlay with the handlers TransitSystem registered
  // (must render OUTSIDE the Canvas — see transitStore note).
  const turnstile = t.mode === "turnstile" && t.tacticFen ? getTurnstileHandlers() : null;
  if (t.mode === "street" && !t.prompt && !turnstile) return null;

  const tap = () => requestTransitInteract();

  return (
    <div style={{
      position: "fixed", left: 0, right: 0, bottom: 18, zIndex: 50, display: "flex",
      flexDirection: "column", alignItems: "center", gap: 8, pointerEvents: "none",
      fontFamily: "'Liberation Sans', sans-serif",
    }}>
      {t.announcement && (
        <div data-testid="transit-announcement" style={{
          background: "rgba(8,10,20,0.82)", color: "#E9ED4C", borderRadius: 12,
          border: "2px solid #E9ED4C", padding: "6px 16px", font: "bold 17px 'Liberation Sans', sans-serif",
          textShadow: "0 1px 2px #000",
        }}>{t.announcement}</div>
      )}
      <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
        {(t.mode === "train" || t.mode === "bus") && (
          <span data-testid="transit-mode-badge" style={{
            background: t.express ? "#75A025" : "#0279EE", color: "#fff", borderRadius: 10,
            font: "bold 14px 'Liberation Sans', sans-serif", padding: "4px 12px",
          }}>{t.mode === "train" ? (t.express ? "EXPRESS TRAIN" : "LOCAL TRAIN") : "BUS"}</span>
        )}
        {t.mode === "train" && (
          <span style={{
            background: "rgba(8,10,20,0.82)", color: "#e8f4ff", borderRadius: 10,
            font: "bold 14px 'Liberation Sans', sans-serif", padding: "4px 12px",
          }}>E / tap to hop off</span>
        )}
      </div>
      {turnstile && <TurnstileGate {...turnstile} />}
      {t.prompt && (
        <button data-testid="transit-prompt" onClick={tap} style={{
          pointerEvents: "auto", cursor: "pointer", touchAction: "manipulation",
          background: "rgba(8,10,20,0.85)", color: "#3be8ff", borderRadius: 14,
          border: "2px solid #3be8ff", padding: "10px 22px",
          font: "bold 18px 'Liberation Sans', sans-serif",
        }}>{t.prompt}</button>
      )}
    </div>
  );
}
