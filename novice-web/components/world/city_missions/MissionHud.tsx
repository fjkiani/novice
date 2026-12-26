"use client";

/**
 * MissionHud.tsx — DOM overlay for the city missions (render OUTSIDE the
 * Canvas, e.g. through CorridorWorld's `hud` prop). Pure DOM/SVG: zero WebGL
 * draw calls. Renders, from the missionStore:
 *   - the full-screen puzzle overlay (TacticalBoard) while a session is open
 *   - the "… — press E" near-anchor chip
 *   - the honest data-unavailable note if the geodata slice fails to load
 * All game logic (move validation, opponent replies, payouts, events) stays in
 * the canvas-side MissionLayer; this component only renders and calls back.
 */
import { TacticalBoard } from "@/components/arcade/TacticalBoard";
import { HUD_CHIP, promptStyle } from "@/components/KidHud";
import { getMissionActions, useMissionHud, type PuzzleSession } from "./missionStore";

const PROMPT_CYAN = "#3be8ff";

function MissionOverlay({
  session, statusMsg, onMove, onClose,
}: {
  session: PuzzleSession;
  statusMsg: string;
  onMove: (from: string, to: string) => boolean;
  onClose: () => void;
}) {
  const boardTheme = session.kind === "dashboard_trap_turbo" ? "trap" : "dojo";
  return (
    <div style={{
      position: "fixed", inset: 0, zIndex: 60, display: "flex", alignItems: "center", justifyContent: "center",
      background: "rgba(4,6,12,0.66)", pointerEvents: "auto",
    }} data-testid="city-mission-overlay">
      <div style={{
        display: "flex", gap: 20, alignItems: "flex-start", padding: 22, borderRadius: 16,
        background: "linear-gradient(150deg,#131722,#0b0c12)", border: "2px solid #3be8ff55",
        font: "14px 'Liberation Sans', sans-serif", color: "#fff",
      }}>
        <TacticalBoard
          fen={session.fen}
          onMove={onMove}
          theme={boardTheme}
          size={440}
          orientation="w"
          testIdPrefix="city-mission-square-"
          testId="city-mission-board"
        />
        <div style={{ maxWidth: 260, display: "flex", flexDirection: "column", gap: 12 }}>
          <div style={{ font: "bold 18px 'Liberation Sans', sans-serif" }}>{session.title}</div>
          <div style={HUD_CHIP}>{statusMsg}</div>
          <div style={{ ...HUD_CHIP, color: "#cfd6e4" }}>{session.source}</div>
          <button style={promptStyle(PROMPT_CYAN)} onClick={onClose} data-testid="city-mission-close">Walk away</button>
        </div>
      </div>
    </div>
  );
}

export function MissionHud() {
  const s = useMissionHud();
  const actions = getMissionActions();

  if (s.session && actions) {
    return <MissionOverlay session={s.session} statusMsg={s.statusMsg} onMove={actions.move} onClose={actions.close} />;
  }
  if (s.dataError) {
    return (
      <div data-testid="city-mission-error" style={{ ...HUD_CHIP, position: "fixed", bottom: 14, left: "50%", transform: "translateX(-50%)", zIndex: 55, color: "#ffb0b0" }}>
        city missions unavailable: {s.dataError}
      </div>
    );
  }
  if (s.nearLabel) {
    return (
      <div style={{ ...HUD_CHIP, position: "fixed", bottom: 64, left: "50%", transform: "translateX(-50%)", zIndex: 55, pointerEvents: "none" }}>
        {s.nearLabel}
      </div>
    );
  }
  return null;
}
