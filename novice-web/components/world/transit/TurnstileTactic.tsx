"use client";

/**
 * TurnstileTactic.tsx — the 12-second Turnstile Chess Tactic fare gate.
 *
 * Reuses the repo's TacticalBoard (components/arcade/TacticalBoard.tsx) verbatim:
 * input is validated here, the board only renders. Puzzle data is REAL —
 * engine-verified traps from the repo's db/seed/traps_verified.json
 * ("chess-coach data/traps.json (MIT (c) 2026)"), baked into data/transitData.ts.
 * Solve within 12 s -> EXPRESS unlocked. Fail/timeout -> local retry, no
 * punishment (you can also ride local immediately).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Chess } from "chess.js";
import { TacticalBoard } from "@/components/arcade/TacticalBoard";
import { setSquareClickSeam, useTransit } from "./transitStore";

export interface ActiveTactic { name: string; fen: string; solutionUci: string; solutionSan: string }

/**
 * Store-driven DOM overlay (mount it anywhere — it reads the transit store).
 * Rendered through createPortal to document.body by TurnstileGate so it can
 * live inside the R3F tree while drawing plain DOM.
 */
export function TurnstileTactic({
  onSolved, onSkip, onWrong,
}: {
  onSolved: (san: string) => void;
  onSkip: () => void;
  onWrong: () => void;              // legal move, wrong move — timer keeps running
}) {
  const t = useTransit();
  const secondsLeft = t.timerLeft ?? 12;
  const round = t.tacticRound;
  const tactic: ActiveTactic = {
    name: t.tacticName ?? "Turnstile Tactic",
    fen: t.tacticFen ?? "",
    solutionUci: t.tacticSolutionUci ?? "",
    solutionSan: t.tacticSolutionSan ?? "",
  };
  const [note, setNote] = useState("Find the punishing move before the light turns red!");
  const [wrongAt, setWrongAt] = useState(0);
  const busy = useRef(false);
  useEffect(() => { setNote("Find the punishing move before the light turns red!"); }, [round]);

  const tryMove = useCallback((from: string, to: string): boolean => {
    if (busy.current || !tactic.fen) return false;
    busy.current = true;
    try {
      const game = new Chess(tactic.fen);
      const mv = game.move({ from, to });
      if (mv && `${mv.from}${mv.to}` === tactic.solutionUci) {
        setNote(`${tactic.solutionSan} — turnstile opens! EXPRESS unlocked.`);
        onSolved(tactic.solutionSan);
        return true;
      }
      setWrongAt(Date.now());
      setNote("Legal — but not the trap. Look again!");
      onWrong();
      return false;
    } catch {
      setWrongAt(Date.now());
      setNote("That move isn't legal here.");
      return false;
    } finally {
      busy.current = false;
    }
  }, [tactic, onSolved, onWrong]);

  // Test seam: e2e drives the REAL click handler (ChessTableScene pattern —
  // installed once per mount, refreshed via ref so it never captures stale state).
  const clickRef = useRef<(sq: string) => void>(() => {});
  clickRef.current = (sq: string) => {
    const el = document.querySelector(`[data-testid="tsq-${sq}"]`);
    if (el) el.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  };
  useEffect(() => {
    setSquareClickSeam((sq) => clickRef.current(sq));
    return () => setSquareClickSeam(null);
  }, []);

  return (
    <div data-testid="turnstile-overlay"
      style={{
        position: "fixed", inset: 0, zIndex: 60, display: "flex", alignItems: "center", justifyContent: "center",
        background: "rgba(6,8,14,0.72)", fontFamily: "'Liberation Sans', sans-serif",
        pointerEvents: "auto", // TransitHud root is pointer-events:none; this modal must catch clicks itself
      }}>
      <div style={{
        background: "linear-gradient(160deg,#12141d,#0b0c12)", borderRadius: 18, padding: "18px 20px",
        boxShadow: "0 0 0 3px #E9ED4C88, 0 18px 60px #000c", maxWidth: "min(92vw, 520px)", textAlign: "center",
      }}>
        <div style={{ display: "flex", gap: 8, justifyContent: "center", alignItems: "center", marginBottom: 10 }}>
          <span data-testid="turnstile-timer" style={{
            font: "bold 26px 'Liberation Sans', sans-serif",
            color: secondsLeft <= 4 ? "#ff5d6c" : "#E9ED4C",
            background: "#000a", borderRadius: 10, padding: "2px 14px",
          }}>{secondsLeft}s</span>
          <span style={{
            font: "bold 17px 'Liberation Sans', sans-serif", color: "#e8f4ff",
            background: "#0279EE33", border: "1px solid #0279EE", borderRadius: 10, padding: "3px 12px",
          }}>Turnstile Tactic — {tactic.name}</span>
        </div>
        <TacticalBoard
          key={round}
          fen={tactic.fen || null}
          onMove={tryMove}
          theme="dojo"
          size={Math.min(420, Math.round(Math.min(window.innerWidth, window.innerHeight) * 0.62))}
          testIdPrefix="tsq-"
          testId="turnstile-board"
        />
        <div data-testid="turnstile-note" style={{
          color: "#e8f4ff", font: "bold 18px 'Liberation Sans', sans-serif", minHeight: 26, marginTop: 10,
          opacity: wrongAt && Date.now() - wrongAt < 400 ? 0.5 : 1,
        }}>{note}</div>
        <button data-testid="turnstile-skip" onClick={onSkip}
          style={{
            marginTop: 8, font: "bold 16px 'Liberation Sans', sans-serif", color: "#e8f4ff",
            background: "#1d3c66", border: "1px solid #3be8ff", borderRadius: 10, padding: "8px 18px",
            cursor: "pointer", touchAction: "manipulation",
          }}>
          Skip — ride the local instead
        </button>
      </div>
    </div>
  );
}

import { getTransit } from "./transitStore";

/** Always mounted inside the R3F tree; portals the DOM overlay when active. */
export function TurnstileGate(props: { onSolved: (san: string) => void; onSkip: () => void; onWrong: () => void }) {
  const t = useTransit();
  if (t.mode !== "turnstile" || !t.tacticFen) return null;
  // NOTE: no portal — TurnstileGate is rendered by TransitHud in the DOM tree
  // (outside the Canvas). react-dom portals cannot render through the r3f
  // reconciler, so this component must never mount inside <Canvas>.
  return <TurnstileTactic {...props} />;
}
