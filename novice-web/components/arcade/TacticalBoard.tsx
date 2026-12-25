"use client";

/**
 * TacticalBoard.tsx — Phase 4C shared arcade board for /puzzles, /trainer and
 * /missions (Vault Heist + Catch the Trap). One 800x800 SVG:
 *   - per-theme square palette + glowing arena frame
 *   - original in-repo SVG pieces (PieceSvg) that GLIDE between FENs
 *     (vacated square with the same piece -> newly filled square)
 *   - tap-to-select with legal-move dots (chess.js)
 *   - overlay API: arrows (red threat / gold trap / gold best) and rings
 *     (amber hanging / forked targets)
 * Input is still validated by the page's onMove; the board never decides
 * correctness, it only renders.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Chess, type Square } from "chess.js";
import { PieceDefs, PieceSvg, type PieceCode } from "./PieceSvg";

export type BoardTheme = "dojo" | "vault" | "trap" | "trainer";
export interface BoardArrow { from: string; to: string; color: string; pulse?: boolean }
export interface BoardRing { sq: string; color: string }

export const THEMES: Record<BoardTheme, { light: string; dark: string; frame: string; glow: string; select: string }> = {
  dojo:    { light: "#dfeffd", dark: "#4f7fb0", frame: "#1d3c66", glow: "#3be8ff", select: "#3be8ff" },
  vault:   { light: "#f6e7c1", dark: "#b07a2a", frame: "#5a3b10", glow: "#ffb02e", select: "#ffe066" },
  trap:    { light: "#f3dede", dark: "#9c3b4a", frame: "#4a1420", glow: "#ff5d6c", select: "#ffd34d" },
  trainer: { light: "#ebe4fb", dark: "#6d5aa8", frame: "#2c2050", glow: "#b48cff", select: "#3be8ff" },
};

const FILES = ["a", "b", "c", "d", "e", "f", "g", "h"];
const SQ = 100;

interface PlacedPiece { id: number; type: PieceCode; color: "w" | "b"; sq: string }

function placementOf(fen: string): { type: PieceCode; color: "w" | "b"; sq: string }[] {
  const out: { type: PieceCode; color: "w" | "b"; sq: string }[] = [];
  const rows = fen.split(" ")[0]!.split("/");
  rows.forEach((row, r) => {
    let f = 0;
    for (const ch of row) {
      if (/\d/.test(ch)) { f += Number(ch); continue; }
      out.push({ type: ch.toLowerCase() as PieceCode, color: ch === ch.toUpperCase() ? "w" : "b", sq: `${FILES[f]}${8 - r}` });
      f += 1;
    }
  });
  return out;
}

/** Diff two placements so moved pieces keep their id (-> CSS glide). */
function diffPieces(prev: PlacedPiece[], fen: string, nextId: { current: number }): PlacedPiece[] {
  const next = placementOf(fen);
  const prevBySq = new Map(prev.map((p) => [p.sq, p]));
  const used = new Set<number>();
  const result: (PlacedPiece | null)[] = next.map((n) => {
    const same = prevBySq.get(n.sq);
    if (same && same.type === n.type && same.color === n.color) { used.add(same.id); return { ...same }; }
    return null;
  });
  const nextSqs = new Set(next.map((n) => n.sq));
  next.forEach((n, i) => {
    if (result[i]) return;
    // prefer a piece whose old square is now empty (a real move), else any unused match
    const cands = prev.filter((p) => !used.has(p.id) && p.type === n.type && p.color === n.color);
    const mover = cands.find((p) => !nextSqs.has(p.sq)) ?? cands[0];
    if (mover) { used.add(mover.id); result[i] = { ...mover, sq: n.sq }; }
    else { result[i] = { id: nextId.current++, ...n }; }
  });
  return result as PlacedPiece[];
}

function xy(sq: string, flip: boolean): [number, number] {
  const f = FILES.indexOf(sq[0]!);
  const r = Number(sq[1]) - 1;
  return flip ? [(7 - f) * SQ, r * SQ] : [f * SQ, (7 - r) * SQ];
}

function arrowPath(from: string, to: string, flip: boolean): string {
  const [x1, y1] = xy(from, flip).map((v) => v + SQ / 2) as [number, number];
  const [x2, y2] = xy(to, flip).map((v) => v + SQ / 2) as [number, number];
  const dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy) || 1;
  const ux = dx / len, uy = dy / len, nx = -uy, ny = ux;
  const start = 18, head = 34, hw = 26, sw = 9;
  const sx = x1 + ux * start, sy = y1 + uy * start;
  const ex = x2 - ux * 10, ey = y2 - uy * 10;
  const bx = ex - ux * head, by = ey - uy * head;
  const p = (x: number, y: number) => `${x.toFixed(1)} ${y.toFixed(1)}`;
  return `M${p(sx + nx * sw, sy + ny * sw)} L${p(bx + nx * sw, by + ny * sw)} L${p(bx + nx * hw, by + ny * hw)} `
    + `L${p(ex, ey)} L${p(bx - nx * hw, by - ny * hw)} L${p(bx - nx * sw, by - ny * sw)} L${p(sx - nx * sw, sy - ny * sw)} Z`;
}

export interface TacticalBoardProps {
  fen: string | null;
  onMove?: (from: string, to: string) => boolean;
  arrows?: BoardArrow[];
  rings?: BoardRing[];
  theme: BoardTheme;
  /** rendered CSS size in px (the SVG scales) */
  size?: number;
  testIdPrefix: string;
  testId?: string;
  disabled?: boolean;
  /** "w" = white at the bottom */
  orientation?: "w" | "b";
}

export function TacticalBoard({ fen, onMove, arrows = [], rings = [], theme, size = 560, testIdPrefix, testId, disabled, orientation = "w" }: TacticalBoardProps) {
  const t = THEMES[theme];
  const flip = orientation === "b";
  const nextId = useRef(1);
  const [pieces, setPieces] = useState<PlacedPiece[]>([]);
  const [selected, setSelected] = useState<string | null>(null);

  useEffect(() => {
    if (!fen) { setPieces([]); return; }
    setPieces((prev) => diffPieces(prev, fen, nextId));
    setSelected(null);
  }, [fen]);

  const chess = useMemo(() => { try { return fen ? new Chess(fen) : null; } catch { return null; } }, [fen]);
  const targets = useMemo(() => {
    if (!chess || !selected) return new Set<string>();
    return new Set(chess.moves({ square: selected as Square, verbose: true }).map((m) => m.to));
  }, [chess, selected]);

  const click = (sq: string) => {
    if (!chess || disabled) return;
    const p = chess.get(sq as Square);
    if (selected && sq !== selected && targets.has(sq)) {
      const ok = onMove?.(selected, sq) ?? false;
      setSelected(ok ? null : (p && p.color === chess.turn() ? sq : null));
      return;
    }
    setSelected(p && p.color === chess.turn() && sq !== selected ? sq : null);
  };

  const squares: { sq: string; light: boolean; x: number; y: number }[] = [];
  for (let r = 8; r >= 1; r--) for (let f = 0; f < 8; f++) {
    const sq = `${FILES[f]}${r}`;
    const [x, y] = xy(sq, flip);
    squares.push({ sq, light: (f + r) % 2 === 0, x, y });
  }

  return (
    <div data-testid={testId} data-board-theme={theme}
      style={{
        width: size, height: size, padding: Math.round(size * 0.022), boxSizing: "content-box",
        borderRadius: Math.round(size * 0.04),
        background: `linear-gradient(145deg, ${t.frame}, #0b0c12 70%, ${t.frame})`,
        boxShadow: `0 0 0 3px ${t.glow}88, 0 0 32px ${t.glow}55, inset 0 0 18px #0008`,
      }}>
      <svg viewBox="0 0 800 800" width={size} height={size} style={{ display: "block", borderRadius: Math.round(size * 0.02), touchAction: "manipulation" }}>
        <PieceDefs />
        <style>{`
          .tb-piece { transition: transform 260ms cubic-bezier(.3,.7,.2,1); }
          @keyframes tbPulse { 0%,100% { opacity: .95 } 50% { opacity: .45 } }
          .tb-pulse { animation: tbPulse 1.1s ease-in-out infinite; }
          @keyframes tbRing { 0%,100% { stroke-width: 7 } 50% { stroke-width: 11 } }
          .tb-ring { animation: tbRing 1.2s ease-in-out infinite; }
        `}</style>
        {squares.map(({ sq, light, x, y }) => (
          <g key={sq} data-testid={`${testIdPrefix}${sq}`} onClick={() => click(sq)} style={{ cursor: disabled ? "default" : "pointer" }}>
            <rect x={x} y={y} width={SQ} height={SQ} fill={light ? t.light : t.dark} />
            {sq === selected && <rect x={x} y={y} width={SQ} height={SQ} fill={t.select} opacity={0.45} />}
          </g>
        ))}
        {/* coordinates */}
        {FILES.map((f, i) => (
          <text key={`f${f}`} x={(flip ? 7 - i : i) * SQ + 96} y={795} fontSize={14} fontWeight={700}
            fontFamily="'Liberation Sans', sans-serif" textAnchor="end" fill={(flip ? 7 - i : i) % 2 === 0 ? t.light : t.dark} pointerEvents="none">{f}</text>
        ))}
        {[1, 2, 3, 4, 5, 6, 7, 8].map((r) => {
          const row = flip ? r - 1 : 8 - r;
          return (
            <text key={`r${r}`} x={5} y={row * SQ + 18} fontSize={15} fontWeight={700}
              fontFamily="'Liberation Sans', sans-serif" fill={row % 2 === 0 ? t.dark : t.light} pointerEvents="none">{r}</text>
          );
        })}
        {rings.map((rg, i) => {
          const [x, y] = xy(rg.sq, flip);
          return <circle key={`ring${i}`} className="tb-ring" cx={x + SQ / 2} cy={y + SQ / 2} r={44} fill="none" stroke={rg.color} strokeWidth={8} pointerEvents="none" data-testid={`ring-${rg.sq}`} />;
        })}
        {pieces.map((p) => {
          const [x, y] = xy(p.sq, flip);
          return (
            <g key={p.id} className="tb-piece" style={{ transform: `translate(${x}px, ${y}px)` }} pointerEvents="none">
              <PieceSvg type={p.type} color={p.color} />
            </g>
          );
        })}
        {[...targets].map((sq) => {
          const [x, y] = xy(sq, flip);
          const occupied = chess?.get(sq as Square);
          return occupied
            ? <circle key={`t${sq}`} cx={x + 50} cy={y + 50} r={45} fill="none" stroke={t.select} strokeWidth={6} opacity={0.85} pointerEvents="none" />
            : <circle key={`t${sq}`} cx={x + 50} cy={y + 50} r={14} fill={t.select} opacity={0.8} pointerEvents="none" />;
        })}
        {arrows.map((a, i) => (
          <path key={`arrow${i}`} d={arrowPath(a.from, a.to, flip)} fill={a.color} stroke="#0008" strokeWidth={2.5}
            className={a.pulse ? "tb-pulse" : undefined} opacity={0.9} pointerEvents="none"
            data-testid={`arrow-${a.from}${a.to}`} />
        ))}
      </svg>
    </div>
  );
}
