/**
 * PieceSvg.tsx — Phase 4C original chess piece set (authored in-repo, no
 * third-party piece art: the common open sets are GPL / CC BY-SA). Drawn in a
 * 100x100 box: shared pedestal + per-piece silhouette, ivory / obsidian
 * gradients, contrasting detail strokes. Rendered inside TacticalBoard's SVG
 * (defs for gradients + drop shadow live there).
 */
import type { ReactElement } from "react";

export type PieceCode = "p" | "n" | "b" | "r" | "q" | "k";

const PEDESTAL = (
  <>
    <path d="M20 86 H80 a4 4 0 0 1 4 4 v2 a2 2 0 0 1 -2 2 H18 a2 2 0 0 1 -2 -2 v-2 a4 4 0 0 1 4 -4 Z" />
    <rect x="27" y="77" width="46" height="10" rx="3" />
  </>
);

const BODY_TALL = "M34 78 C38 64 42 54 41 44 H59 C58 54 62 64 66 78 Z";

const SHAPES: Record<PieceCode, (detail: string) => ReactElement> = {
  p: () => (
    <>
      {PEDESTAL}
      <path d="M36 78 C38 63 44 55 44 49 H56 C56 55 62 63 64 78 Z" />
      <rect x="37" y="42" width="26" height="7" rx="3.5" />
      <circle cx="50" cy="30" r="13" />
    </>
  ),
  r: (d) => (
    <>
      {PEDESTAL}
      <path d="M32 78 L35 42 H65 L68 78 Z" />
      <path d="M27 42 V20 H37 V28 H45 V20 H55 V28 H63 V20 H73 V42 Z" />
      <path d="M35 52 H65" stroke={d} strokeWidth="3" fill="none" />
    </>
  ),
  n: (d) => (
    <>
      {PEDESTAL}
      <path d="M30 78 C29 64 35 55 44 49 C38 47 31 49 26 54 C21 50 22 41 29 34 C35 26 42 20 51 18 L55 9 L60 19 C73 25 77 44 73 61 L71 78 Z" />
      <circle cx="45" cy="32" r="3.4" fill={d} stroke="none" />
      <path d="M58 24 C66 34 68 48 64 64" stroke={d} strokeWidth="3" fill="none" strokeLinecap="round" />
    </>
  ),
  b: (d) => (
    <>
      {PEDESTAL}
      <path d="M36 78 C40 66 44 60 44 55 H56 C56 60 60 66 64 78 Z" />
      <path d="M50 19 C64 30 67 45 58 55 H42 C33 45 36 30 50 19 Z" />
      <circle cx="50" cy="14" r="5.5" />
      <path d="M55 30 L45 43" stroke={d} strokeWidth="3.4" fill="none" strokeLinecap="round" />
    </>
  ),
  q: () => (
    <>
      {PEDESTAL}
      <path d={BODY_TALL} />
      <path d="M27 28 L34 50 L39 23 L45 44 L50 18 L55 44 L61 23 L66 50 L73 28 L67 54 H33 Z" />
      {[[27, 26], [39, 21], [50, 15], [61, 21], [73, 26]].map(([x, y]) => (
        <circle key={`${x}`} cx={x} cy={y} r="4.2" />
      ))}
    </>
  ),
  k: (d) => (
    <>
      {PEDESTAL}
      <path d={BODY_TALL} />
      <path d="M33 54 C28 41 35 33 50 33 C65 33 72 41 67 54 Z" />
      <rect x="46" y="8" width="8" height="25" rx="2" />
      <rect x="38" y="14" width="24" height="8" rx="2" />
      <path d="M38 46 H62" stroke={d} strokeWidth="3" fill="none" />
    </>
  ),
};

/** One piece, positioned by the parent <g>. color: "w" ivory | "b" obsidian. */
export function PieceSvg({ type, color }: { type: PieceCode; color: "w" | "b" }) {
  const white = color === "w";
  const detail = white ? "#7a5a2e" : "#d8b86a";
  return (
    <g
      filter="url(#pieceShadow)"
      fill={white ? "url(#ivory)" : "url(#obsidian)"}
      stroke={white ? "#3a2a18" : "#05050a"}
      strokeWidth="2.6"
      strokeLinejoin="round"
    >
      {SHAPES[type](detail)}
    </g>
  );
}

/** Gradient + shadow defs, emitted once per board SVG. */
export function PieceDefs() {
  return (
    <defs>
      <linearGradient id="ivory" x1="0" y1="0" x2="0.4" y2="1">
        <stop offset="0" stopColor="#fffdf6" />
        <stop offset="0.55" stopColor="#f1e6cc" />
        <stop offset="1" stopColor="#cdb98f" />
      </linearGradient>
      <linearGradient id="obsidian" x1="0" y1="0" x2="0.4" y2="1">
        <stop offset="0" stopColor="#5a5d72" />
        <stop offset="0.5" stopColor="#262836" />
        <stop offset="1" stopColor="#0c0c14" />
      </linearGradient>
      <filter id="pieceShadow" x="-20%" y="-20%" width="140%" height="150%">
        <feDropShadow dx="0" dy="3.5" stdDeviation="2.4" floodColor="#000" floodOpacity="0.5" />
      </filter>
    </defs>
  );
}
