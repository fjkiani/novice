"use client";

/**
 * /trainer — Comeback Dojo (Mistake-to-Mastery). Serves the kid's own
 * blunder_cards ONE MOVE BEFORE their real-game mistake.
 *
 * Phase 4C consistency rule: every number on screen comes from ONE source at
 * a time — the card (/api/mastery/next) before the review, the review
 * response (/api/mastery/review) after it. (4B rendered the HOPE CHESS banner
 * from the review but the hope count from the stale card — contradictory.)
 *   before review: red arrow = opponent's threat (threat_uci, engine null-move)
 *   after review:  gold arrow = engine best move, amber rings = forked targets
 *   shields: clean streak 0..3 (3 = MASTERED + bonus, server-authoritative)
 */
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { Chess } from "chess.js";
import { TacticalBoard, type BoardArrow, type BoardRing } from "@/components/arcade/TacticalBoard";
import { ArcadeShell } from "@/components/arcade/ArcadeShell";
import { ShieldIcon } from "@/components/arcade/Icons";

interface CardDto {
  card_id: string; fen: string; motif: string;
  warning_kind: "Threat" | "Hanging" | "Plan"; warning_copy: string;
  cp_loss: number; box: number; hope_count: number; selector: string;
  threat_uci?: string; clean_streak?: number; mastery_target?: number;
}
interface ReviewDto {
  outcome: "clean" | "solved_alt" | "wrong" | "hope";
  box: number; interval: string; clean_streak: number; hope_chess: boolean;
  hope_count: number; mastered: boolean; coins_awarded: number;
  best_uci?: string; best_targets?: string[]; played_uci?: string; mistake_uci?: string;
}
interface CoachDto { commentary: string; model: string; grounded: boolean; cache: string }

const WARN_COLOR: Record<string, string> = { Threat: "#ff7a59", Hanging: "#ffb02e", Plan: "#3be8ff" };
const MOTIF_LABEL: Record<string, string> = {
  missed_fork: "fork", missed_pin: "pin", missed_skewer: "skewer", mate_threat_missed: "mate threat",
  back_rank_mate: "back-rank mate", hung_piece: "hanging piece", hung_queen: "hanging queen",
  endgame_slip: "endgame", other: "tactic",
};
const INTERVAL_WORDS: Record<string, string> = {
  "10m": "in 10 minutes", "1d": "tomorrow", "3d": "in 3 days", "7d": "in a week", "16d": "in 16 days", "35d": "in 5 weeks",
};

export default function TrainerPage() {
  return <Suspense fallback={null}><Trainer /></Suspense>;
}

function useLayout() {
  const [v, setV] = useState({ board: 480, wide: true });
  useEffect(() => {
    const f = () => {
      const w = window.innerWidth, h = window.innerHeight;
      const wide = w >= 900;
      const byH = h - (wide ? 200 : 430);
      const byW = wide ? w - 420 : w - 48;
      setV({ board: Math.max(280, Math.min(580, byH, byW)), wide });
    };
    f(); window.addEventListener("resize", f);
    return () => window.removeEventListener("resize", f);
  }, []);
  return v;
}

function Trainer() {
  const [childId, setChildId] = useState("");
  const [card, setCard] = useState<CardDto | null>(null);
  const [fen, setFen] = useState<string | null>(null);
  const [msg, setMsg] = useState("loading card…");
  const [review, setReview] = useState<ReviewDto | null>(null);
  const [coach, setCoach] = useState<CoachDto | null>(null);
  const busy = useRef(false);
  const { board: boardSize, wide } = useLayout();

  useEffect(() => { setChildId(new URLSearchParams(window.location.search).get("childId") ?? ""); }, []);

  const load = useCallback(() => {
    if (!childId) return;
    setReview(null); setCoach(null);
    fetch(`/api/mastery/next?child_id=${encodeURIComponent(childId)}`)
      .then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json() as Promise<CardDto>; })
      .then((c) => { setCard(c); setFen(c.fen); setMsg(c.warning_copy); })
      .catch(() => { setCard(null); setFen(null); setMsg("No mistakes saved yet — play a game at the park first!"); });
  }, [childId]);

  useEffect(() => { load(); }, [load]);

  const tryMove = useCallback((from: string, to: string): boolean => {
    if (!card || busy.current || review) return false;
    const ghost = new Chess(card.fen);
    let move;
    try { move = ghost.move({ from, to, promotion: "q" }); } catch { return false; }
    if (!move) return false;
    busy.current = true;
    fetch("/api/mastery/review", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ card_id: card.card_id, move_uci: `${from}${to}` }),
    }).then(async (r) => {
      if (!r.ok) {
        const e = await r.json().catch(() => ({ detail: "" }));
        throw new Error(String(e.detail ?? r.status));
      }
      return r.json() as Promise<ReviewDto>;
    })
      .then((res) => {
        setFen(ghost.fen());
        setReview(res);
        const when = INTERVAL_WORDS[res.interval] ?? `in ${res.interval}`;
        if (res.mastered) setMsg(`MASTERED! This mistake is beaten. +${res.coins_awarded} bonus coins`);
        else if (res.outcome === "clean") setMsg(`Clean! You found the best move. See you ${when}.`);
        else if (res.hope_chess) setMsg(`Hope chess! The gold arrow shows the stronger move. Back ${when}.`);
        else setMsg(`Not the best move — the gold arrow shows it. Back ${when}.`);
        // coach tip: the REAL coach route (cache + grounding validator). With no
        // LLM key this is the deterministic dry-run template — labelled a tip.
        if (res.mistake_uci) {
          fetch("/api/coach/comment", {
            method: "POST", headers: { "content-type": "application/json" },
            body: JSON.stringify({ fen: card.fen, motif: MOTIF_LABEL[card.motif] ?? "tactic", role: "kid", move_uci: res.mistake_uci, child_id: childId }),
          }).then((r) => (r.ok ? r.json() as Promise<CoachDto> : null)).then((c) => { if (c?.grounded) setCoach(c); }).catch(() => {});
        }
      })
      .catch((e) => setMsg(/mistake you are replaying/.test(String(e.message)) ? "That's the move from your game — find a better one!" : "could not reach the trainer server"))
      .finally(() => { busy.current = false; });
    return true;
  }, [card, review, childId]);

  // ONE source per phase (see header)
  const streak = review ? review.clean_streak : card?.clean_streak ?? 0;
  const target = card?.mastery_target ?? 3;
  const hopeCount = review ? review.hope_count : card?.hope_count ?? null;

  useEffect(() => {
    (window as unknown as Record<string, unknown>).__noviceTrainerMove = (from: string, to: string) => tryMove(from, to);
    (window as unknown as Record<string, unknown>).__noviceTrainerState = () => ({
      cardId: card?.card_id ?? null, warningKind: card?.warning_kind ?? null,
      selector: card?.selector ?? null, hopeCount, cleanStreak: streak,
      threatUci: card?.threat_uci ?? null,
      msg, review, mastered: review?.mastered ?? false,
      coinsAwarded: review?.coins_awarded ?? 0, coach,
      fen,
    });
  });

  const arrows: BoardArrow[] = [];
  const rings: BoardRing[] = [];
  if (card && !review && card.threat_uci) arrows.push({ from: card.threat_uci.slice(0, 2), to: card.threat_uci.slice(2, 4), color: "#ff3b4e", pulse: true });
  if (review?.best_uci) {
    arrows.push({ from: review.best_uci.slice(0, 2), to: review.best_uci.slice(2, 4), color: "#ffc531" });
    for (const sq of review.best_targets ?? []) rings.push({ sq, color: "#ffb02e" });
  }
  const boardFen = review && review.best_uci && card ? card.fen : fen;   // show the lesson position under the arrows
  const warnColor = card ? WARN_COLOR[card.warning_kind] : "#cfd8ea";
  const lesson = card ? MOTIF_LABEL[card.motif] ?? "tactic" : null;

  const panel = (
    <div data-testid="trainer-panel" style={{ display: "flex", flexDirection: "column", gap: 12, width: wide ? 340 : "min(560px, 94vw)" }}>
      {card && (
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <span data-testid="trainer-lesson" style={chip("#b48cff")}>Lesson: {lesson}</span>
          <span data-testid="trainer-hope" data-count={hopeCount ?? ""} style={chip("#ff9a7a")}>Hope chess: {hopeCount ?? "—"}</span>
        </div>
      )}
      <div data-testid="trainer-shields" data-streak={streak} style={{ display: "flex", alignItems: "center", gap: 8, padding: "8px 12px", borderRadius: 14, background: "#ffffff0d", border: "1.5px solid #b48cff55" }}>
        {Array.from({ length: target }, (_, i) => <ShieldIcon key={i} filled={i < streak} testId={`trainer-shield-${i}`} />)}
        <span style={{ color: "#dcd0ff", fontWeight: 800, fontSize: 14, marginLeft: 4 }}>{streak}/{target} clean to master</span>
      </div>
      {review && (
        <div data-testid="trainer-coach" data-model={coach?.model ?? ""} style={{ position: "relative", background: "#f4efff", color: "#22183f", borderRadius: 16, padding: "10px 14px", boxShadow: "0 4px 14px #0008" }}>
          <div style={{ font: "900 11px 'Liberation Sans', sans-serif", letterSpacing: 2, color: "#6d5aa8", marginBottom: 4 }}>COACH TIP</div>
          <div style={{ font: "15px/1.35 'Liberation Sans', sans-serif" }}>{coach ? coach.commentary : "…"}</div>
        </div>
      )}
      {review?.mastered && (
        <div data-testid="trainer-mastered" style={{ color: "#ffd34d", font: "bold 22px 'Liberation Sans', sans-serif" }}>MASTERED! +{review.coins_awarded} bonus coins</div>
      )}
      {review && !review.mastered && (
        <button data-testid="trainer-next" onClick={load}
          style={{ padding: "10px 22px", borderRadius: 999, border: "none", background: "#7b5cff", color: "#fff", font: "bold 16px 'Liberation Sans', sans-serif", cursor: "pointer", alignSelf: "flex-start" }}>
          Next mistake
        </button>
      )}
    </div>
  );

  return (
    <ArcadeShell theme="trainer" badge="Comeback Dojo" childId={childId} coinsKey={review?.coins_awarded}>
      <div data-testid="trainer-warning" style={{
        color: review ? (review.outcome === "clean" || review.mastered ? "#9fe870" : "#ffd34d") : warnColor,
        font: "bold 21px 'Liberation Sans', sans-serif", maxWidth: "min(900px, 94vw)", textAlign: "center",
        textShadow: "0 2px 6px #000a", minHeight: 26,
      }}>
        {msg}
      </div>
      <div style={{ display: "flex", flexDirection: wide ? "row" : "column", gap: 22, alignItems: wide ? "flex-start" : "center" }}>
        <TacticalBoard fen={boardFen} onMove={tryMove} theme="trainer" size={boardSize} testIdPrefix="tsq-"
          testId="trainer-board" arrows={arrows} rings={rings} disabled={!!review} orientation={card ? (new Chess(card.fen).turn()) : "w"} />
        {panel}
      </div>
    </ArcadeShell>
  );
}

const chip = (c: string): React.CSSProperties => ({
  padding: "5px 12px", borderRadius: 999, border: `1.5px solid ${c}`, color: c, background: `${c}18`,
  font: "bold 14px 'Liberation Sans', sans-serif",
});
