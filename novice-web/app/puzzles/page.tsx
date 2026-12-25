"use client";

/**
 * /puzzles — Puzzle Dojo (Phase 4A). Minimal kid-safe 2D surface for the
 * CC0 Lichess puzzle slice. Format contract: the API's FEN is AFTER the
 * opponent's setup move (setup_move_uci auto-played server-side before we
 * ever render). The kid plays every other move of solution_uci; the
 * opponent's replies are auto-played from the solution; coins are awarded
 * SERVER-side by POST /api/puzzles/solve (+10, first solve only).
 */
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { Chess } from "chess.js";
import { TacticalBoard } from "@/components/arcade/TacticalBoard";
import { ArcadeShell, useBoardSize } from "@/components/arcade/ArcadeShell";

interface PuzzleDto {
  puzzle_id: string;
  fen: string;
  setup_move_uci: string;
  solution_uci: string[];
  rating: number;
  themes: string[];
  coins_on_solve: number;
  // the API also returns the RAW pre-setup FEN so tests can assert the setup
  // move was actually applied (kid-facing UI renders only the post-setup FEN)
  fen_before?: string;
}

const THEME_LABEL: Record<string, string> = {
  fork: "Fork", pin: "Pin", skewer: "Skewer", backRankMate: "Back-rank mate",
  hangingPiece: "Hanging piece", mateIn1: "Mate in 1", mateIn2: "Mate in 2",
};

export default function PuzzleDojo() {
  return <Suspense fallback={null}><Dojo /></Suspense>;
}

function Dojo() {
  const search = typeof window !== "undefined" ? new URLSearchParams(window.location.search) : null;
  const childId = search?.get("childId") ?? "";
  const theme = search?.get("theme") ?? undefined;

  const [puzzle, setPuzzle] = useState<PuzzleDto | null>(null);
  const [board, setBoard] = useState<Chess | null>(null);
  const [line, setLine] = useState<string[]>([]);          // kid moves played so far
  const [msg, setMsg] = useState("loading puzzle…");
  const [solved, setSolved] = useState(false);
  const [coins, setCoins] = useState<number | null>(null);
  const [wrongAt, setWrongAt] = useState(0);
  const [orientation, setOrientation] = useState<"w" | "b">("w");
  const busy = useRef(false);

  useEffect(() => {
    if (!childId) { setMsg("missing childId"); return; }
    const qs = new URLSearchParams({ child_id: childId });
    if (theme) qs.set("theme", theme);
    fetch(`/api/puzzles/next?${qs}`)
      .then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json() as Promise<PuzzleDto>; })
      .then((p) => { setPuzzle(p); setBoard(new Chess(p.fen)); setOrientation(new Chess(p.fen).turn()); setMsg("your move — find the best move"); })
      .catch((e) => setMsg(`puzzle unavailable (${e.message})`));
  }, [childId, theme]);

  /** Kid's move: validated against the solution line; opponent replies auto-play. */
  const tryMove = useCallback((from: string, to: string): boolean => {
    if (!puzzle || !board || busy.current) return false;
    if (solved) { setMsg("already solved — no extra coins (play a new puzzle for +10)"); return false; }
    const kidSolutions = puzzle.solution_uci.filter((_, i) => i % 2 === 0);
    const kidIdx = line.length;
    if (kidIdx >= kidSolutions.length) return false;
    const move = board.move({ from, to, promotion: "q" });
    if (!move) return false;
    const expected = kidSolutions[kidIdx]!;
    const isMateIn1 = puzzle.themes.includes("mateIn1");
    const ok = move.san!.replace(/[+#]/g, "") !== "" && (move.san === expected || isCorrectUci(move, expected));
    const boardAfter = new Chess(board.fen()); // board already mutated
    if (!ok && !(isMateIn1 && boardAfter.isCheckmate())) {
      board.undo();
      setWrongAt(Date.now());
      setMsg("not the best move — look again");
      return false;
    }
    // correct: play the opponent's reply from the solution, if any
    const oppIdx = kidIdx * 2 + 1;
    if (oppIdx < puzzle.solution_uci.length) {
      const reply = puzzle.solution_uci[oppIdx]!;
      const r = board.move({ from: reply.slice(0, 2), to: reply.slice(2, 4), promotion: "q" });
      if (!r) { setMsg("puzzle line error"); return true; }
    }
    const nextLine = [...line, move.san!];
    setLine(nextLine);
    setBoard(new Chess(board.fen()));
    if (nextLine.length >= kidSolutions.length) {
      busy.current = true;
      setMsg("solving…");
      fetch("/api/puzzles/solve", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ child_id: childId, puzzle_id: puzzle.puzzle_id, moves: nextLine }),
      }).then((r) => r.json() as Promise<{ coins_awarded: number; already_solved: boolean }>)
        .then((res) => {
          setSolved(true);
          setCoins(res.coins_awarded);
          setMsg(res.already_solved
            ? "already solved — no extra coins (play a new puzzle for +10)"
            : `SOLVED! +${res.coins_awarded} coins`);
        })
        .catch(() => setMsg("could not reach the dojo server"))
        .finally(() => { busy.current = false; });
    } else {
      setMsg("great — keep going");
    }
    return true;
  }, [puzzle, board, line, solved, childId]);

  // test seam (mirrors /table's __noviceSquareClick): deterministic move input
  useEffect(() => {
    (window as unknown as Record<string, unknown>).__novicePuzzleMove = (from: string, to: string) => tryMove(from, to);
    (window as unknown as Record<string, unknown>).__novicePuzzleState = () => ({
      solved, line: [...line], msg, coins,
      fen: board?.fen() ?? null, puzzleId: puzzle?.puzzle_id ?? null,
      // e2e assertions: rendered FEN is AFTER the setup move (differs from the
      // CSV's pre-blunder FEN), and the solution line the UI is playing against
      fenBefore: puzzle ? puzzle.fen_before ?? null : null,
      solution: puzzle ? [...puzzle.solution_uci] : null,
    });
  });

  const boardSize = useBoardSize(250);
  const themeLabel = puzzle ? (THEME_LABEL[puzzle.themes[0] ?? ""] ?? "Tactic") : null;

  return (
    <ArcadeShell theme="dojo" badge="Puzzle Dojo" childId={childId} coinsKey={coins}>
      {puzzle && (
        <div data-testid="puzzle-meta" style={{ display: "flex", gap: 10, alignItems: "center" }}>
          <span style={chip("#3be8ff")}>Find the {themeLabel}</span>
          <span style={chip("#ffd34d")}>Level {puzzle.rating}</span>
          <span style={chip("#9fe870")}>{orientation === "w" ? "White" : "Black"} to move</span>
        </div>
      )}
      <div data-testid="puzzle-status" style={{
        color: solved ? "#ffd34d" : "#e8f4ff", font: "bold 22px 'Liberation Sans', sans-serif", textAlign: "center",
        textShadow: "0 2px 6px #000a", opacity: wrongAt && Date.now() - wrongAt < 400 ? 0.5 : 1, minHeight: 28,
      }}>
        {msg}
      </div>
      <TacticalBoard fen={board?.fen() ?? null} onMove={tryMove} theme="dojo" size={boardSize}
        testId="puzzle-board" testIdPrefix="sq-" orientation={orientation} disabled={solved} />
      <div data-testid="puzzle-coins" style={{ color: "#ffd34d", font: "bold 20px 'Liberation Sans', sans-serif", minHeight: 26 }}>
        {coins === null ? "" : solved ? `+${coins} coins` : ""}
      </div>
    </ArcadeShell>
  );
}

const chip = (c: string): React.CSSProperties => ({
  padding: "5px 12px", borderRadius: 999, border: `1.5px solid ${c}`, color: c, background: `${c}18`,
  font: "bold 14px 'Liberation Sans', sans-serif",
});

/** chess.js SAN vs stored UCI: normalize by replaying the move on a temp board. */
function isCorrectUci(move: { from: string; to: string; promotion?: string }, expectedUci: string): boolean {
  return `${move.from}${move.to}${move.promotion ?? ""}` === expectedUci.replace("0", "");
}
