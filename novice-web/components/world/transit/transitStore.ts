/**
 * transitStore.ts — tiny external store + test seams for the TransitSystem.
 *
 * Why not React state in the scene? The repo's HUD/proximity pattern (ParkScene,
 * SubwayStairs ProximityPad) deliberately avoids per-frame React re-renders:
 * the 3D system writes here at most a few times a second, and the DOM HUD
 * subscribes via useSyncExternalStore.
 *
 * Seams (e2e contract, see INTEGRATION.md):
 *  - window.__noviceTransitState -> { mode, station, express, timerLeft }  (always those 4)
 *      + { prompt, announcement, tacticName, tacticFen, ridePos, driveLocked } extras
 *  - window.__noviceTransitAction()  -> same code path as pressing E / tapping the HUD button
 *  - window.__noviceSquareClick(sq)  -> while the turnstile board is open, clicks a real
 *      TacticalBoard square (mirrors /table's seam; installed by TurnstileTactic).
 */
import { useSyncExternalStore } from "react";

export type TransitMode = "street" | "stairs" | "turnstile" | "train" | "bus";

export interface TransitState {
  mode: TransitMode;
  /** station complex / bus stop context label */
  station: string;
  /** true after solving the Turnstile Chess Tactic (next train ride is nonstop) */
  express: boolean;
  /** seconds left on the turnstile clock; null when the timer is not running */
  timerLeft: number | null;
  /** HUD interaction prompt, e.g. "press E / tap — enter the subway (14 St-Union Sq)" */
  prompt: string | null;
  /** station/stop announcement line ("Now arriving: 8 St-NYU") */
  announcement: string | null;
  /** active turnstile tactic (name + FEN + engine solution) while mode === 'turnstile' */
  tacticName: string | null;
  tacticFen: string | null;
  tacticSolutionUci: string | null;
  tacticSolutionSan: string | null;
  /** retry round (re-mounts the board each attempt) */
  tacticRound: number;
  /** vehicle position while riding (for parent minimap/seams) */
  ridePos: { x: number; z: number } | null;
  /** true while TransitSystem moves the player (parent walker must stand down) */
  driveLocked: boolean;
}

export const INITIAL_TRANSIT: TransitState = {
  mode: "street", station: "", express: false, timerLeft: null,
  prompt: null, announcement: null, tacticName: null, tacticFen: null,
  tacticSolutionUci: null, tacticSolutionSan: null, tacticRound: 0,
  ridePos: null, driveLocked: false,
};

let state: TransitState = INITIAL_TRANSIT;
const listeners = new Set<() => void>();

export function getTransit(): TransitState { return state; }

export function setTransit(patch: Partial<TransitState>): void {
  state = { ...state, ...patch };
  publishSeam();
  for (const l of listeners) l();
}

function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  return () => { listeners.delete(cb); };
}

/** React hook for the DOM HUD. */
export function useTransit(): TransitState {
  return useSyncExternalStore(subscribe, getTransit, getTransit);
}

/* ---------------- interact queue (E key / tap / e2e) ---------------- */
let interactQueued = false;

/** Queue one interact pulse; drained once by TransitSystem's useFrame. */
export function requestTransitInteract(): void { interactQueued = true; }

/** @internal — TransitSystem drains this once per frame. */
export function drainTransitInteract(): boolean {
  const v = interactQueued;
  interactQueued = false;
  return v;
}

/* ---------------- window seams ---------------- */
type SeamWindow = {
  __noviceTransitState?: TransitState;
  __noviceTransitAction?: () => void;
  __noviceSquareClick?: (sq: string) => void;
};

function publishSeam(): void {
  const w = window as unknown as SeamWindow;
  w.__noviceTransitState = state;
  w.__noviceTransitAction = requestTransitInteract;
}

/** Idempotent install for the always-on seams (safe on first render). */
export function installTransitSeams(): void { publishSeam(); }

/* ---------------- turnstile handlers (canvas -> DOM HUD bridge) ----------------
 * TurnstileTactic is DOM and must render OUTSIDE the Canvas (see missionStore:
 * react-dom portals cannot render through the r3f reconciler). TransitSystem
 * (canvas) registers the fare-gate outcome handlers here; TransitHud (DOM)
 * renders the tactic overlay and calls back through this registry. */
export interface TurnstileHandlers {
  onSolved: (san: string) => void;
  onSkip: () => void;
  onWrong: () => void;
}
let turnstileHandlers: TurnstileHandlers | null = null;
export function setTurnstileHandlers(h: TurnstileHandlers | null): void { turnstileHandlers = h; }
export function getTurnstileHandlers(): TurnstileHandlers | null { return turnstileHandlers; }

/** Turnstile overlay installs/uninstalls __noviceSquareClick on mount/unmount. */
export function setSquareClickSeam(fn: ((sq: string) => void) | null): void {
  (window as unknown as SeamWindow).__noviceSquareClick = fn ?? undefined;
}
