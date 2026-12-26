/**
 * missionStore.ts — tiny external store bridging the canvas-side MissionLayer
 * to the DOM-side MissionHud (transitStore pattern: the 3D system writes a few
 * times a second at most, the DOM HUD subscribes via useSyncExternalStore).
 *
 * Why: react-dom's createPortal inside the @react-three/fiber reconciler cannot
 * render DOM ("R3F: Div is not part of the THREE namespace") and a null-child
 * portal crashes the fiber commit outright. So every DOM surface of the city
 * missions (loading/error note, near-anchor chip, the TacticalBoard puzzle
 * overlay) renders in MissionHud, OUTSIDE the Canvas, driven by this store.
 * The live PuzzleSession (with its chess.js board) is shared by reference —
 * MissionLayer owns all game logic and registers the move/close actions here.
 */
import { useSyncExternalStore } from "react";
import type { Chess } from "chess.js";
import type { CityMissionKind } from "./MissionLayer";

export interface PuzzleSession {
  kind: CityMissionKind;
  anchorId: string;
  title: string;
  contentId: string;     // lichess puzzle_id | trap_id chosen at open time
  board: Chess;          // live board (kid moves + auto opponent replies)
  kidMoves: string[];    // expected kid moves (solution even indices / punish)
  oppMoves: string[];    // stored opponent replies (odd indices)
  step: number;
  fen: string;
  source: string;        // provenance line shown to the kid
}

export interface MissionHudState {
  /** true until the geodata slice loads (or fails) */
  loading: boolean;
  /** honest load failure — shown verbatim, never silent */
  dataError: string | null;
  /** "… — press E" chip while near an unclaimed anchor (null while a session is open) */
  nearLabel: string | null;
  /** open puzzle session (shared live object; null when closed) */
  session: PuzzleSession | null;
  statusMsg: string;
}

export interface MissionActions {
  /** validate + apply a kid move on the live session board (returns false to reject) */
  move: (from: string, to: string) => boolean;
  close: () => void;
}

const INITIAL: MissionHudState = {
  loading: true, dataError: null, nearLabel: null, session: null, statusMsg: "",
};

let state: MissionHudState = INITIAL;
let actions: MissionActions | null = null;
const listeners = new Set<() => void>();

export function getMissionHud(): MissionHudState { return state; }
export function getMissionActions(): MissionActions | null { return actions; }

export function setMissionHud(patch: Partial<MissionHudState>): void {
  state = { ...state, ...patch };
  for (const l of listeners) l();
}

/** MissionLayer registers its move/close handlers (fresh every render). */
export function setMissionActions(a: MissionActions | null): void { actions = a; }

function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  return () => { listeners.delete(cb); };
}

/** React hook for the DOM HUD. */
export function useMissionHud(): MissionHudState {
  return useSyncExternalStore(subscribe, getMissionHud, getMissionHud);
}
