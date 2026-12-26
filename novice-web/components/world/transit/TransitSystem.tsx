"use client";

/**
 * TransitSystem.tsx — rideable MTA subway + NYC bus for CorridorWorld.
 *
 * EVERYTHING here is real saved data (see data/transitData.ts for provenance):
 *  - 9 real subway stairs (MTA entrances i9wp-a4ja) nearest the spine anchors
 *  - Turnstile Chess Tactic at the fare line: 12 s, real engine-verified trap FENs
 *    (repo db/seed/traps_verified.json)
 *  - an N train physically riding the real N..S20R polyline 49 St -> Canal St,
 *    real 90 s inter-station headway compressed to 8-12 s of game time
 *  - M5 + M104 buses on their real GTFS-M polylines with real stop names
 *
 * Draw-call budget (full math in INTEGRATION.md): stairs 1 merged + 9 sign
 * sprites + platforms/turnstiles 1 + track/tunnel 1 + train 1 (+1 interior
 * while riding) + 2 buses x (1 body + 1 sign) (+1 interior while riding)
 * => 16 street-level, <= 18 riding. The turnstile overlay is DOM (0 calls).
 *
 * Mount INSIDE the corridor <Canvas>; render <TransitHud /> as a DOM sibling.
 * While riding (mode !== 'street') this component MOVES playerRef and the
 * camera; the corridor walk controller must stand down (see INTEGRATION.md).
 */
import { useEffect, useMemo, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import { SignSprite } from "@/components/SubwayStairs";
import {
  STAIRS_PLACED, STAIRS_ALL, N_TRAIN, BUS_M5, BUS_M104, TACTICS, SUBWAY_TRACK_Y,
  type StairEntry, type BusStop, type BusRoute,
} from "./data/transitData";
import { coloredBox, coloredCylinder, mergeColored, ribbon, wallAlong, sampleAt, chaseCam } from "./geometry";
import {
  drainTransitInteract, getTransit, INITIAL_TRANSIT, installTransitSeams,
  requestTransitInteract, setSquareClickSeam, setTransit, setTurnstileHandlers,
  type TransitState,
} from "./transitStore";

/* ---------------- constants (documented compressions — no invented data) ---------------- */
const TRACK_Y = SUBWAY_TRACK_Y;          // -8: subway level under the street
const STAIR_DURATION_S = 1.8;            // stair-walk transition street -> fare line
const TURNSTILE_SECONDS = 12;            // Turnstile Chess Tactic clock (task spec)
const TRAIN_DWELL_S = 4;                 // local dwell per station (doors open)
const TRAIN_OUT_OF_SERVICE_S = 6;        // terminal layup before the next trip
const SEG_DIVISOR = 9;                   // real 90 s headway -> ~10 s game time (clamp 8-12)
const clampSeg = (sec: number) => Math.max(8, Math.min(12, Math.round(sec / SEG_DIVISOR)));
const BUS_SPEED_MPS = 13;                // compressed cruising speed (real M5 avg ~5 m/s)
const BUS_DWELL_S = 3;
const BUS_OUT_OF_SERVICE_S = 5;
const PROXIMITY_M = 2.6;                 // same pad radius as repo SubwayStairs
const BUS_DATA: Record<"M5" | "M104", BusRoute> = { M5: BUS_M5, M104: BUS_M104 };

/* ---------------- tiny schedule engine (shared by train + buses) ---------------- */
interface SchedEvent { kind: "dwell" | "run" | "layover"; t0: number; t1: number; from: number; to: number; idx: number }
interface Schedule { events: SchedEvent[]; total: number }

function buildSchedule(stopsS: number[], dwellS: number[], segDurS: number[], layoverS: number): Schedule {
  const events: SchedEvent[] = [];
  let t = 0;
  for (let i = 0; i < stopsS.length; i++) {
    events.push({ kind: "dwell", t0: t, t1: t + dwellS[i]!, from: stopsS[i]!, to: stopsS[i]!, idx: i });
    t += dwellS[i]!;
    if (i + 1 < stopsS.length) {
      const dt = segDurS[i]!;
      events.push({ kind: "run", t0: t, t1: t + dt, from: stopsS[i]!, to: stopsS[i + 1]!, idx: i });
      t += dt;
    }
  }
  const end = stopsS[stopsS.length - 1] ?? 0;
  events.push({ kind: "layover", t0: t, t1: t + layoverS, from: end, to: stopsS[0] ?? 0, idx: 0 });
  return { events, total: t + layoverS };
}

const mod = (a: number, n: number) => ((a % n) + n) % n;

function schedAt(sched: Schedule, t: number): SchedEvent {
  const tc = mod(t, sched.total);
  for (const e of sched.events) if (tc >= e.t0 && tc < e.t1) return e;
  return sched.events[sched.events.length - 1]!;
}

/** Absolute sim time when the vehicle next STARTS dwelling at stop `idx` (never null for valid idx). */
function nextDwellStart(sched: Schedule, t: number, idx: number): number {
  const tc = mod(t, sched.total);
  let wrap = Infinity;
  for (const e of sched.events) {
    if (e.kind === "dwell" && e.idx === idx) {
      if (e.t0 >= tc) return t + (e.t0 - tc);
      wrap = Math.min(wrap, t + (e.t0 + sched.total - tc));
    }
  }
  return wrap;
}

/* ---------------- component ---------------- */
export interface TransitSystemProps {
  /** walker root (three Object3D); TransitSystem moves it while riding */
  playerRef: React.RefObject<THREE.Object3D | null>;
  /** chase-cam target; falls back to the R3F default camera */
  camera?: THREE.PerspectiveCamera;
  /**
   * optional external input bridge from the corridor controller:
   * { current: { interact?: boolean } } — a rising edge acts like pressing E.
   * Keyboard E and the HUD tap seam work regardless.
   */
  input?: { current?: { interact?: boolean } | null } | null;
  /** fired whenever { mode, station, express } changes */
  onRideChange?: (state: TransitState) => void;
}

type Phase =
  | { mode: "street" }
  | { mode: "stairs"; t: number; from: StairEntry; entryStationIdx: number }
  | { mode: "turnstile"; stationIdx: number; left: number }
  | { mode: "train"; stationIdx: number; express: boolean; boarded: boolean; exprS: number; exprSpeed: number }
  | { mode: "bus"; route: "M5" | "M104"; boardingStopIdx: number | null };

export function TransitSystem({ playerRef, camera, input, onRideChange }: TransitSystemProps) {
  const three = useThree();
  const cam = camera ?? (three.camera as THREE.PerspectiveCamera);
  const phaseRef = useRef<Phase>({ mode: "street" });
  const simRef = useRef({ trainT: 0, M5: 0, M104: 0 });
  const busSeamT = useRef(0); // 2 Hz accumulator for __noviceTransitVehicle
  const inputEdge = useRef(false);
  const lastPrompt = useRef<string | null>(null);
  const lastAnnounce = useRef<string | null>(null);
  const lastTimerShown = useRef<number | null>(null);
  const lastNotify = useRef<{ mode: string; station: string; express: boolean }>({ mode: "street", station: "", express: false });
  const onRideChangeRef = useRef(onRideChange);
  onRideChangeRef.current = onRideChange;

  // --- mission wiring: Dashboard Trap Turbo express pass (sticky). When the
  // MissionLayer dispatches "novice:express-unlocked" (trap-reversal puzzle
  // solved, server-verified), the NEXT subway entry skips the turnstile
  // tactic and boards the express train directly.
  const expressPassRef = useRef(false);
  useEffect(() => {
    const onExpress = () => { expressPassRef.current = true; };
    window.addEventListener("novice:express-unlocked", onExpress);
    return () => window.removeEventListener("novice:express-unlocked", onExpress);
  }, []);

  /* ---------- merged geometry (1 draw call per chunk, one shared material each) ---------- */
  const geometries = useRef<THREE.BufferGeometry[]>([]);

  /** real N..S20R slice: bed + 2 rails + tunnel walls (ONE merged mesh) */
  const track = useMemo(() => {
    const parts: THREE.BufferGeometry[] = [
      ribbon(N_TRAIN.pts, 4.4, TRACK_Y - 0.06, "#23262e"),
      wallAlong(N_TRAIN.pts, -5.2, 5.2, TRACK_Y - 0.5, "#2c313c"),
      wallAlong(N_TRAIN.pts, 5.2, 5.2, TRACK_Y - 0.5, "#2c313c"),
      ribbon(N_TRAIN.pts, 10.6, TRACK_Y + 4.4, "#1a1d24"), // tunnel ceiling
    ];
    for (const off of [-0.72, 0.72]) {
      const railPts = N_TRAIN.pts.map((p, i) => {
        const a = N_TRAIN.pts[Math.max(0, i - 1)]!;
        const b = N_TRAIN.pts[Math.min(N_TRAIN.pts.length - 1, i + 1)]!;
        const dx = b[0] - a[0]; const dz = b[1] - a[1];
        const len = Math.hypot(dx, dz) || 1;
        return [p[0] + (-dz / len) * off, p[1] + (dx / len) * off] as [number, number];
      });
      parts.push(ribbon(railPts, 0.14, TRACK_Y + 0.08, "#aab2bd"));
    }
    const g = mergeColored(parts);
    geometries.current.push(g);
    return g;
  }, []);

  /** side platforms + fare-line turnstiles for all 9 real stations (ONE merged mesh) */
  const platforms = useMemo(() => {
    const parts: THREE.BufferGeometry[] = [];
    for (const st of N_TRAIN.stations) {
      const p = sampleAt(N_TRAIN.pts, N_TRAIN.arc, st.s);
      const rx = Math.cos(p.angle); const rz = -Math.sin(p.angle); // right of southbound travel
      const px = p.x + rx * 8.5; const pz = p.z + rz * 8.5;
      parts.push(coloredBox(9, 0.5, 34, "#39414e", px, TRACK_Y + 0.25, pz, p.angle));
      parts.push(coloredBox(9, 0.08, 33, "#E9ED4C", px, TRACK_Y + 0.52, pz, p.angle));
      const fx = p.x + rx * 12.5; const fz = p.z + rz * 12.5;
      parts.push(coloredBox(0.7, 1.1, 0.7, "#8b949e", fx - 1.2, TRACK_Y + 0.55, fz, p.angle));
      parts.push(coloredBox(0.7, 1.1, 0.7, "#8b949e", fx + 1.2, TRACK_Y + 0.55, fz, p.angle));
      parts.push(coloredBox(3.1, 0.12, 0.34, "#0279EE", fx, TRACK_Y + 1.0, fz, p.angle));
    }
    const g = mergeColored(parts);
    geometries.current.push(g);
    return g;
  }, []);

  /** ALL 9 placed stairs merged into ONE mesh (adapted from repo SubwayStairs proportions) */
  const stairsMesh = useMemo(() => {
    const parts: THREE.BufferGeometry[] = [];
    for (const s of STAIRS_PLACED) {
      parts.push(coloredBox(2.4, 0.1, 2.2, "#20242c", s.x, -0.55, s.z));
      for (let i = 0; i < 3; i++) parts.push(coloredBox(2.2, 0.14, 0.4, "#3c4350", s.x, -0.42 + i * 0.32, s.z - 0.8 + i * 0.35));
      parts.push(coloredBox(0.06, 0.06, 2.6, "#8b949e", s.x - 1.15, 0.15, s.z + 0.5));
      parts.push(coloredBox(0.06, 0.06, 2.6, "#8b949e", s.x + 1.15, 0.15, s.z + 0.5));
      parts.push(coloredCylinder(0.045, 0.045, 1.8, 8, "#0279EE", s.x + 1.5, 0.9, s.z + 0.9));
      parts.push(coloredBox(0.34, 0.34, 0.34, "#E9ED4C", s.x + 1.5, 1.95, s.z + 0.9));
    }
    const g = mergeColored(parts);
    geometries.current.push(g);
    return g;
  }, []);

  /** N train body — R46-style silhouette, compressed to 15 m length (real ~22.8 m) */
  const trainBody = useMemo(() => {
    const parts: THREE.BufferGeometry[] = [
      coloredBox(3.7, 3.1, 15, "#0279EE", 0, 1.75, 0),
      coloredBox(3.72, 0.9, 13.2, "#0b1a2a", 0, 2.35, 0),
      coloredBox(3.72, 0.55, 0.9, "#0b1a2a", 0, 1.35, 7.55),
      coloredBox(3.2, 0.5, 0.3, "#ffd34d", -1.2, 0.75, 7.5),
      coloredBox(3.2, 0.5, 0.3, "#ffd34d", 1.2, 0.75, 7.5),
      coloredBox(3.72, 0.35, 15, "#1d3c66", 0, 0.35, 0),
      coloredBox(0.5, 0.9, 15, "#E9ED4C", 0, 3.5, 0),
    ];
    for (const zz of [-5.4, -1.8, 1.8, 5.4]) {
      for (const xx of [-1.75, 1.75]) parts.push(coloredCylinder(0.45, 0.45, 0.3, 10, "#16181d", xx, 0.45, zz));
    }
    const g = mergeColored(parts);
    geometries.current.push(g);
    return g;
  }, []);

  const trainInterior = useMemo(() => {
    const parts: THREE.BufferGeometry[] = [
      coloredBox(3.3, 0.08, 14.2, "#3c4350", 0, 0.55, 0),
      coloredBox(1.0, 0.45, 12, "#2f5e8f", -1.05, 0.85, 0),
      coloredBox(1.0, 0.45, 12, "#2f5e8f", 1.05, 0.85, 0),
    ];
    for (const zz of [-4, -1.5, 1.5, 4]) parts.push(coloredCylinder(0.035, 0.035, 2.4, 6, "#8b949e", 0, 1.8, zz));
    const g = mergeColored(parts);
    geometries.current.push(g);
    return g;
  }, []);

  /** bus body — REAL MTA dimensions 12.2 m x 2.55 m x 3.1 m */
  const busBody = useMemo(() => {
    const parts: THREE.BufferGeometry[] = [
      coloredBox(2.55, 3.1, 12.2, "#0279EE", 0, 1.85, 0),
      coloredBox(2.57, 1.1, 10.6, "#0b1a2a", 0, 2.45, 0),
      coloredBox(2.57, 0.7, 0.4, "#0b1a2a", 0, 2.0, 6.05),
      coloredBox(2.57, 0.3, 12.2, "#e8f4ff", 0, 0.5, 0),
      coloredBox(0.9, 0.35, 0.2, "#ffd34d", -0.8, 1.1, 6.1),
      coloredBox(0.9, 0.35, 0.2, "#ffd34d", 0.8, 1.1, 6.1),
    ];
    for (const zz of [-3.9, 3.9]) {
      for (const xx of [-1.25, 1.25]) parts.push(coloredCylinder(0.55, 0.55, 0.34, 12, "#16181d", xx, 0.55, zz));
    }
    const g = mergeColored(parts);
    geometries.current.push(g);
    return g;
  }, []);

  const busInterior = useMemo(() => {
    const parts: THREE.BufferGeometry[] = [coloredBox(2.2, 0.08, 11.4, "#3c4350", 0, 0.6, 0)];
    for (let i = 0; i < 6; i++) parts.push(coloredBox(2.1, 0.55, 0.16, "#2f5e8f", 0, 1.0, -4.4 + i * 1.8));
    const g = mergeColored(parts);
    geometries.current.push(g);
    return g;
  }, []);

  /* ---------- schedules ---------- */
  const trainSched = useMemo(() => {
    const stations = N_TRAIN.stations;
    const dwell = stations.map(() => TRAIN_DWELL_S);
    const segDur: number[] = [];
    for (let i = 0; i + 1 < stations.length; i++) {
      segDur.push(clampSeg(stations[i + 1]?.realGapSec ?? 90));
    }
    return buildSchedule(stations.map((s) => s.s), dwell, segDur, TRAIN_OUT_OF_SERVICE_S);
  }, []);
  const busScheds = useMemo(() => ({
    M5: buildSchedule(BUS_M5.stops.map((s) => s.s), BUS_M5.stops.map(() => BUS_DWELL_S),
      BUS_M5.stops.slice(0, -1).map((s, i) => (BUS_M5.stops[i + 1]!.s - s.s) / BUS_SPEED_MPS), BUS_OUT_OF_SERVICE_S),
    M104: buildSchedule(BUS_M104.stops.map((s) => s.s), BUS_M104.stops.map(() => BUS_DWELL_S),
      BUS_M104.stops.slice(0, -1).map((s, i) => (BUS_M104.stops[i + 1]!.s - s.s) / BUS_SPEED_MPS), BUS_OUT_OF_SERVICE_S),
  }), []);

  /* ---------- lifecycle ---------- */
  useEffect(() => {
    installTransitSeams();
    const onKey = (e: KeyboardEvent) => { if (e.key === "e" || e.key === "E") requestTransitInteract(); };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      setSquareClickSeam(null);
      for (const g of geometries.current) g.dispose();
      setTransit({ ...INITIAL_TRANSIT });
    };
  }, []);

  /* ---------- helpers ---------- */
  const notify = () => {
    const t = getTransit();
    const last = lastNotify.current;
    if (t.mode !== last.mode || t.station !== last.station || t.express !== last.express) {
      lastNotify.current = { mode: t.mode, station: t.station, express: t.express };
      onRideChangeRef.current?.(t);
    }
  };

  const nearestNStationIdx = (x: number, z: number): number => {
    let best = 0; let bd = Infinity;
    N_TRAIN.stations.forEach((st, i) => {
      const d = Math.hypot(st.x - x, st.z - z);
      if (d < bd) { bd = d; best = i; }
    });
    return best;
  };

  /** nearest REAL saved stair within 400 m (exit snapping — i9wp-a4ja full table) */
  const nearestStair = (x: number, z: number): StairEntry | null => {
    let best: StairEntry | null = null; let bd = Infinity;
    for (const s of STAIRS_ALL) {
      const d = Math.hypot(s.x - x, s.z - z);
      if (d < bd) { bd = d; best = s; }
    }
    return bd < 400 ? best : null;
  };

  const placePlayer = (x: number, y: number, z: number) => {
    const p = playerRef.current;
    if (p) p.position.set(x, y, z);
  };

  const setAnnounce = (msg: string, extra: Partial<TransitState> = {}) => {
    if (lastAnnounce.current !== msg) {
      lastAnnounce.current = msg;
      setTransit({ announcement: msg, ...extra });
    }
  };

  /* ---------- transitions ---------- */
  const enterSubway = (stair: StairEntry) => {
    const entryIdx = nearestNStationIdx(stair.x, stair.z);
    const entry = N_TRAIN.stations[entryIdx]!;
    phaseRef.current = { mode: "stairs", t: 0, from: stair, entryStationIdx: entryIdx };
    lastAnnounce.current = null;
    setTransit({
      mode: "stairs", station: stair.station, prompt: null, timerLeft: null,
      announcement: stair.station === entry.name
        ? `Heading down to the ${entry.name} platform`
        : `${stair.station} has no N train — walking underground to the nearest N platform: ${entry.name}`,
    });
    notify();
  };

  const openTurnstile = (stationIdx: number) => {
    // Dashboard Trap Turbo pass (mission event): straight to the express platform
    if (expressPassRef.current) {
      expressPassRef.current = false;
      lastAnnounce.current = null;
      setTransit({
        mode: "turnstile", station: N_TRAIN.stations[stationIdx]!.name,
        timerLeft: null, prompt: null,
        announcement: "Trap Turbo pass — EXPRESS unlocked, straight to the platform",
      });
      notify();
      proceedToPlatform(stationIdx, true);
      return;
    }
    const tac = TACTICS[0]!;
    phaseRef.current = { mode: "turnstile", stationIdx, left: TURNSTILE_SECONDS };
    lastAnnounce.current = null;
    setTransit({
      mode: "turnstile", station: N_TRAIN.stations[stationIdx]!.name,
      tacticName: tac.name, tacticFen: tac.fen,
      tacticSolutionUci: tac.solutionUci, tacticSolutionSan: tac.solutionSan,
      tacticRound: 0, timerLeft: TURNSTILE_SECONDS, prompt: null,
      announcement: "Turnstile Chess Tactic — solve in 12 s for the EXPRESS train",
    });
    notify();
  };

  const proceedToPlatform = (stationIdx: number, express: boolean) => {
    phaseRef.current = { mode: "train", stationIdx, express, boarded: false, exprS: 0, exprSpeed: 0 };
    // schedule compression: bring the next train in within ~6 s of game time
    const t = simRef.current.trainT;
    const start = nextDwellStart(trainSched, t, stationIdx);
    if (isFinite(start) && start - t > 10) simRef.current.trainT += start - t - 6;
    lastAnnounce.current = null;
    setTransit({
      mode: "train", station: N_TRAIN.stations[stationIdx]!.name, express,
      timerLeft: null, tacticName: null, tacticFen: null,
      tacticSolutionUci: null, tacticSolutionSan: null, prompt: null,
      announcement: express ? "EXPRESS unlocked — your train runs nonstop to Canal St"
        : "Local train — it stops everywhere; hop off at any station",
    });
    notify();
  };

  const alightTrain = (stationIdx: number) => {
    const st = N_TRAIN.stations[stationIdx]!;
    const stair = nearestStair(st.x, st.z);
    const sx = stair?.x ?? st.x; const sz = stair?.z ?? st.z;
    phaseRef.current = { mode: "street" };
    placePlayer(sx, 0, sz);
    lastAnnounce.current = null;
    lastPrompt.current = null;
    setTransit({
      mode: "street", station: "", express: false, driveLocked: false, ridePos: null, prompt: null,
      announcement: stair ? `Street level — ${stair.station} (${stair.routes})`
        : `Street level — ${st.name} (no saved stair within 400 m)`,
    });
    notify();
  };

  const alightBus = (route: "M5" | "M104", stopIdx: number) => {
    const stop = BUS_DATA[route].stops[stopIdx];
    if (!stop) return;
    phaseRef.current = { mode: "street" };
    placePlayer(stop.x, 0, stop.z);
    lastAnnounce.current = null;
    lastPrompt.current = null;
    setTransit({
      mode: "street", station: "", express: false, driveLocked: false, ridePos: null, prompt: null,
      announcement: `Hopped off the ${route} at ${stop.name}`,
    });
    notify();
  };

  /* ---------- interaction (E key / HUD tap / e2e seam all land here) ---------- */
  const handleInteract = () => {
    const ph = phaseRef.current;
    if (ph.mode === "street") {
      const p = playerRef.current;
      if (!p) return;
      let stairHit: StairEntry | null = null; let sb = Infinity;
      for (const s of STAIRS_PLACED) {
        const d = Math.hypot(s.x - p.position.x, s.z - p.position.z);
        if (d < PROXIMITY_M && d < sb) { sb = d; stairHit = s; }
      }
      if (stairHit) { enterSubway(stairHit); return; }
      for (const route of ["M5", "M104"] as const) {
        const stops = BUS_DATA[route].stops;
        let hit: number | null = null; let hb = Infinity;
        stops.forEach((s: BusStop, i: number) => {
          const d = Math.hypot(s.x - p.position.x, s.z - p.position.z);
          if (d < PROXIMITY_M && d < hb) { hb = d; hit = i; }
        });
        if (hit === null) continue;
        const stopS = stops[hit]!.s;
        const e = schedAt(busScheds[route], simRef.current[route]);
        if (e.kind === "dwell" && Math.abs(e.from - stopS) < 1) {
          phaseRef.current = { mode: "bus", route, boardingStopIdx: null };
          setTransit({ mode: "bus", station: stops[hit]!.name, driveLocked: true, express: false, timerLeft: null, prompt: null, announcement: `${route} — next stop announced` });
          notify();
        } else {
          const start = nextDwellStart(busScheds[route], simRef.current[route], hit);
          const eta = Math.max(0, Math.round(start - simRef.current[route]));
          if (isFinite(start) && start - simRef.current[route] > 10) {
            simRef.current[route] += start - simRef.current[route] - 8; // bring it in ~8 s
          }
          lastAnnounce.current = null;
          setTransit({ prompt: null, announcement: `${route} approaching ${stops[hit]!.name} — arriving in ~${Math.min(eta, 8)} s (compressed schedule)` });
          phaseRef.current = { mode: "bus", route, boardingStopIdx: hit };
        }
        return;
      }
    } else if (ph.mode === "train") {
      if (!ph.boarded) {
        const e = schedAt(trainSched, simRef.current.trainT);
        if (e.kind === "dwell" && e.idx === ph.stationIdx) {
          ph.boarded = true;
          if (ph.express) {
            // express: nonstop from here to Canal St at the average compressed run speed
            const stations = N_TRAIN.stations;
            const dist = (stations[stations.length - 1]!.s - stations[ph.stationIdx]!.s);
            let runTime = 0;
            for (let i = ph.stationIdx; i + 1 < stations.length; i++) runTime += clampSeg(stations[i + 1]?.realGapSec ?? 90);
            ph.exprS = stations[ph.stationIdx]!.s;
            ph.exprSpeed = dist / Math.max(1, runTime);
          }
          lastAnnounce.current = null;
          setTransit({ prompt: null, announcement: ph.express ? "Express to Canal St — nonstop!" : "Next stop — watch the announcements" });
          notify();
        }
      } else {
        const e = schedAt(trainSched, simRef.current.trainT);
        if (!ph.express && e.kind === "dwell") alightTrain(e.idx);
        else if (ph.express && ph.exprS >= N_TRAIN.stations[N_TRAIN.stations.length - 1]!.s - 1) {
          alightTrain(N_TRAIN.stations.length - 1);
        }
      }
    } else if (ph.mode === "bus" && ph.boardingStopIdx !== null) {
      const e = schedAt(busScheds[ph.route], simRef.current[ph.route]);
      if (e.kind === "dwell" && e.idx === ph.boardingStopIdx) {
        const stop = BUS_DATA[ph.route].stops[ph.boardingStopIdx]!;
        phaseRef.current = { mode: "bus", route: ph.route, boardingStopIdx: null };
        lastAnnounce.current = null;
        setTransit({ mode: "bus", station: stop.name, driveLocked: true, express: false, timerLeft: null, prompt: null, announcement: `${ph.route} — next stop announced` });
        notify();
      }
    } else if (ph.mode === "bus" && ph.boardingStopIdx === null) {
      const e = schedAt(busScheds[ph.route], simRef.current[ph.route]);
      if (e.kind === "dwell") alightBus(ph.route, e.idx);
    }
  };

  /* ---------- per-frame state machine ---------- */
  useFrame((_, rawDt) => {
    const dt = Math.min(0.1, rawDt);
    const sim = simRef.current;
    sim.trainT += dt; sim.M5 += dt; sim.M104 += dt;

    // 2 Hz bus-position seam (e2e: __noviceTransitVehicle M5/M104 movement
    // check — same window-seam pattern as VehicleSystem's __noviceVehicleState)
    busSeamT.current += dt;
    if (busSeamT.current >= 0.5) {
      busSeamT.current = 0;
      const out: Record<string, { x: number; z: number }> = {};
      for (const route of ["M5", "M104"] as const) {
        const sched = busScheds[route];
        const t = sim[route];
        const e = schedAt(sched, t);
        const s = e.kind === "run"
          ? e.from + (e.to - e.from) * ((mod(t, sched.total) - e.t0) / Math.max(0.001, e.t1 - e.t0))
          : e.from;
        const p = sampleAt(BUS_DATA[route].pts, BUS_DATA[route].arc, s);
        out[route] = { x: p.x, z: p.z };
      }
      (window as unknown as { __noviceTransitVehicle?: Record<string, { x: number; z: number }> }).__noviceTransitVehicle = out;
    }

    // input: E key + seam queue + optional external flag (edge-detected)
    let interact = drainTransitInteract();
    const flag = input?.current?.interact ?? false;
    if (flag && !inputEdge.current) interact = true;
    inputEdge.current = flag;
    if (interact && phaseRef.current.mode !== "turnstile") handleInteract();

    const ph = phaseRef.current;
    const player = playerRef.current;

    if (ph.mode === "street") {
      // proximity poll (HUD tick pattern — no per-frame React state)
      if (player) {
        const px = player.position.x; const pz = player.position.z;
        let prompt: string | null = null;
        let station = "";
        let stairHit: StairEntry | null = null; let sb = Infinity;
        for (const s of STAIRS_PLACED) {
          const d = Math.hypot(s.x - px, s.z - pz);
          if (d < PROXIMITY_M && d < sb) { sb = d; stairHit = s; }
        }
        if (stairHit) {
          prompt = `press E / tap — enter the subway at ${stairHit.station} (${stairHit.routes})`;
          station = stairHit.station;
        } else {
          for (const route of ["M5", "M104"] as const) {
            let hit: number | null = null; let hb = Infinity;
            BUS_DATA[route].stops.forEach((s: BusStop, i: number) => {
              const d = Math.hypot(s.x - px, s.z - pz);
              if (d < PROXIMITY_M && d < hb) { hb = d; hit = i; }
            });
            if (hit !== null) {
              prompt = `press E / tap — board the ${route} bus at ${BUS_DATA[route].stops[hit]!.name}`;
              station = BUS_DATA[route].stops[hit]!.name;
              break;
            }
          }
        }
        if (prompt !== lastPrompt.current || station !== getTransit().station) {
          lastPrompt.current = prompt;
          setTransit({ prompt, station });
          notify();
        }
      }
      return;
    }

    if (ph.mode === "stairs") {
      ph.t += dt;
      const k = Math.min(1, ph.t / STAIR_DURATION_S);
      if (player) {
        player.position.set(ph.from.x, -k * (0 - TRACK_Y), ph.from.z);
      }
      chaseCam(cam, ph.from.x, TRACK_Y * k, ph.from.z, Math.PI, 0, dt);
      if (k >= 1) openTurnstile(ph.entryStationIdx);
      return;
    }

    if (ph.mode === "turnstile") {
      ph.left -= dt;
      const shown = Math.max(0, Math.ceil(ph.left));
      if (shown !== lastTimerShown.current) {
        lastTimerShown.current = shown;
        setTransit({ timerLeft: shown });
      }
      if (ph.left <= 0) {
        // local retry — no punishment; next real engine-verified trap
        const t = getTransit();
        const cur = TACTICS.findIndex((x) => x.fen === t.tacticFen);
        const next = TACTICS[(Math.max(0, cur) + 1) % TACTICS.length]!;
        ph.left = TURNSTILE_SECONDS;
        lastTimerShown.current = TURNSTILE_SECONDS;
        setTransit({
          tacticName: next.name, tacticFen: next.fen,
          tacticSolutionUci: next.solutionUci, tacticSolutionSan: next.solutionSan,
          tacticRound: t.tacticRound + 1, timerLeft: TURNSTILE_SECONDS,
          announcement: "Time! Local it is — here's the next trap (no penalty)",
        });
      }
      return;
    }

    if (ph.mode === "train") {
      const st = N_TRAIN.stations[ph.stationIdx]!;
      const p = sampleAt(N_TRAIN.pts, N_TRAIN.arc, st.s);
      if (!ph.boarded) {
        // waiting on the platform (fare line, turnstile solved or skipped)
        const e = schedAt(trainSched, sim.trainT);
        if (e.kind === "dwell" && e.idx === ph.stationIdx) {
          setAnnounce(`N train doors OPEN — press E / tap to board (${ph.express ? "EXPRESS to Canal St" : "local"})`,
            { prompt: "press E / tap — board the N train" });
        } else {
          const start = nextDwellStart(trainSched, sim.trainT, ph.stationIdx);
          const eta = Math.max(0, Math.round(start - sim.trainT));
          setAnnounce(`N train arriving in ~${eta} s`, { prompt: null });
        }
        if (player) {
          player.position.set(p.x + Math.cos(p.angle) * 12.5, TRACK_Y + 0.5, p.z - Math.sin(p.angle) * 12.5);
        }
        chaseCam(cam, player?.position.x ?? p.x, TRACK_Y, player?.position.z ?? p.z, p.angle, 0, dt);
        return;
      }
      if (ph.express) {
        // nonstop run to Canal St
        ph.exprS = Math.min(N_TRAIN.stations[N_TRAIN.stations.length - 1]!.s, ph.exprS + ph.exprSpeed * dt);
        const pos = sampleAt(N_TRAIN.pts, N_TRAIN.arc, ph.exprS);
        if (ph.exprS >= N_TRAIN.stations[N_TRAIN.stations.length - 1]!.s - 1) {
          setAnnounce("Now arriving: Canal St — end of the line", { prompt: "press E / tap — hop off here" });
        } else {
          setAnnounce("Running express — nonstop to Canal St", { prompt: null });
        }
        if (player) player.position.set(pos.x, TRACK_Y + 0.9, pos.z);
        setTransit({ ridePos: { x: pos.x, z: pos.z }, driveLocked: true });
        chaseCam(cam, pos.x, TRACK_Y + 1, pos.z, pos.angle, ph.exprSpeed, dt);
        return;
      }
      // local: follow the compressed schedule
      const e = schedAt(trainSched, sim.trainT);
      let s: number; let speed = 0;
      if (e.kind === "dwell") {
        s = e.from;
        const name = N_TRAIN.stations[e.idx]?.name ?? "";
        setAnnounce(`Now arriving: ${name} — press E to hop off`, { prompt: "press E / tap — hop off here" });
      } else if (e.kind === "run") {
        const k = (mod(sim.trainT, trainSched.total) - e.t0) / Math.max(0.001, e.t1 - e.t0);
        s = e.from + (e.to - e.from) * k;
        speed = (e.to - e.from) / Math.max(0.001, e.t1 - e.t0);
        const nextName = N_TRAIN.stations[e.idx + 1]?.name;
        if (nextName) setAnnounce(`Now approaching: ${nextName}`, { prompt: null });
      } else {
        alightTrain(N_TRAIN.stations.length - 1); // laid up at the terminal — put the kid on the street
        return;
      }
      const pos = sampleAt(N_TRAIN.pts, N_TRAIN.arc, s);
      if (player) player.position.set(pos.x, TRACK_Y + 0.9, pos.z);
      setTransit({ ridePos: { x: pos.x, z: pos.z }, driveLocked: true });
      chaseCam(cam, pos.x, TRACK_Y + 1, pos.z, pos.angle, speed, dt);
      return;
    }

    if (ph.mode === "bus") {
      const route = ph.route;
      const sched = busScheds[route];
      const data = BUS_DATA[route];
      if (ph.boardingStopIdx !== null) {
        // queued: waiting at a real bus stop for the bus to arrive
        const stop = data.stops[ph.boardingStopIdx];
        if (!stop) { phaseRef.current = { mode: "street" }; return; }
        const start = nextDwellStart(sched, sim[route], ph.boardingStopIdx);
        const eta = Math.max(0, Math.round(start - sim[route]));
        setAnnounce(eta <= 1 ? `${route} is here — boarding!` : `${route} approaching ${stop.name} — ~${eta} s (compressed)`, { prompt: null });
        const e = schedAt(sched, sim[route]);
        if (e.kind === "dwell" && e.idx === ph.boardingStopIdx) {
          phaseRef.current = { mode: "bus", route, boardingStopIdx: null };
          lastAnnounce.current = null;
          setTransit({ mode: "bus", station: stop.name, driveLocked: true, express: false, timerLeft: null, prompt: null, announcement: `${route} — next stop announced` });
          notify();
        }
        return;
      }
      // riding the bus
      const e = schedAt(sched, sim[route]);
      let s: number; let speed = 0;
      if (e.kind === "dwell") {
        s = e.from;
        const stop = data.stops[e.idx];
        if (stop) setAnnounce(`${route} at ${stop.name} — press E / tap to hop off`, { prompt: "press E / tap — hop off here" });
      } else if (e.kind === "run") {
        const k = (mod(sim[route], sched.total) - e.t0) / Math.max(0.001, e.t1 - e.t0);
        s = e.from + (e.to - e.from) * k;
        speed = BUS_SPEED_MPS;
        let nextName: string | null = null;
        for (const st of data.stops) { if (st.s >= e.to) { nextName = st.name; break; } }
        if (nextName) setAnnounce(`Next stop: ${nextName}`, { prompt: null });
      } else {
        alightBus(route, 0); // bus laid up at the terminal — hop off at the first real stop
        return;
      }
      const pos = sampleAt(data.pts, data.arc, s);
      if (player) player.position.set(pos.x, 0.9, pos.z);
      setTransit({ ridePos: { x: pos.x, z: pos.z }, driveLocked: true });
      chaseCam(cam, pos.x, 1, pos.z, pos.angle, speed, dt);
      return;
    }
  });

  /* ---------- render (3D only; overlays are DOM via portal/HUD) ---------- */
  const ph = phaseRef.current;
  // fare-gate outcome handlers: registered for the DOM-side TurnstileGate
  // (TransitHud) — re-registered every render so closures stay fresh.
  useEffect(() => {
    setTurnstileHandlers({
      onSolved: () => { const p = phaseRef.current; if (p.mode === "turnstile") proceedToPlatform(p.stationIdx, true); },
      onSkip: () => { const p = phaseRef.current; if (p.mode === "turnstile") proceedToPlatform(p.stationIdx, false); },
      onWrong: () => { /* timer keeps running — no punishment */ },
    });
    return () => { setTurnstileHandlers(null); };
  });

  return (
    <group name="TransitSystem">
      {/* one merged mesh + one shared material per chunk */}
      <mesh geometry={stairsMesh}>
        <meshStandardMaterial vertexColors roughness={0.85} metalness={0.05} />
      </mesh>
      <mesh geometry={track}>
        <meshStandardMaterial vertexColors roughness={0.95} side={THREE.DoubleSide} />
      </mesh>
      <mesh geometry={platforms}>
        <meshStandardMaterial vertexColors roughness={0.9} />
      </mesh>

      {/* real i9wp-a4ja station signs (one sprite each — counted in the budget) */}
      {STAIRS_PLACED.map((s, i) => (
        <SignSprite key={i} text={`${s.station} — ${s.routes}`}
          position={[s.x, 2.3, s.z]} width={4.2} height={0.6} fontSize={40} />
      ))}

      {/* N train on the real polyline (interior visible only while riding) */}
      <TrainView trainSched={trainSched} simRef={simRef} body={trainBody} interior={trainInterior}
        playerRiding={ph.mode === "train" && ph.boarded} />

      {/* buses on their real polylines: one body + one sign sprite each */}
      {(["M5", "M104"] as const).map((route) => (
        <BusView key={route} route={route} sched={busScheds[route]} data={BUS_DATA[route]}
          simRef={simRef} body={busBody} interior={busInterior}
          playerRiding={ph.mode === "bus" && ph.route === route && ph.boardingStopIdx === null} />
      ))}

    </group>
  );
}

/* ---------------- vehicle views (positions driven by the shared sim clock) ---------------- */

interface SimClocks { trainT: number; M5: number; M104: number }

function TrainView({ trainSched, simRef, body, interior, playerRiding }: {
  trainSched: Schedule;
  simRef: React.RefObject<SimClocks>;
  body: THREE.BufferGeometry; interior: THREE.BufferGeometry;
  playerRiding: boolean;
}) {
  const ref = useRef<THREE.Group>(null);
  useFrame(() => {
    const g = ref.current;
    if (!g) return;
    const t = simRef.current?.trainT ?? 0;
    const e = schedAt(trainSched, t);
    const s = e.kind === "run"
      ? e.from + (e.to - e.from) * ((mod(t, trainSched.total) - e.t0) / Math.max(0.001, e.t1 - e.t0))
      : e.from;
    const p = sampleAt(N_TRAIN.pts, N_TRAIN.arc, s);
    g.position.set(p.x, TRACK_Y, p.z);
    g.rotation.y = p.angle;
  });
  return (
    <group ref={ref} name="N-Train">
      <mesh geometry={body}><meshStandardMaterial vertexColors roughness={0.6} metalness={0.15} /></mesh>
      <mesh geometry={interior} visible={playerRiding}><meshStandardMaterial vertexColors roughness={0.9} /></mesh>
    </group>
  );
}

function BusView({ route, sched, data, simRef, body, interior, playerRiding }: {
  route: "M5" | "M104";
  sched: Schedule;
  data: BusRoute;
  simRef: React.RefObject<SimClocks>;
  body: THREE.BufferGeometry; interior: THREE.BufferGeometry;
  playerRiding: boolean;
}) {
  const ref = useRef<THREE.Group>(null);
  useFrame(() => {
    const g = ref.current;
    if (!g) return;
    const t = simRef.current?.[route] ?? 0;
    const e = schedAt(sched, t);
    const s = e.kind === "run"
      ? e.from + (e.to - e.from) * ((mod(t, sched.total) - e.t0) / Math.max(0.001, e.t1 - e.t0))
      : e.from;
    const p = sampleAt(data.pts, data.arc, s);
    g.position.set(p.x, 0, p.z);
    g.rotation.y = p.angle;
  });
  return (
    <group ref={ref} name={`Bus-${route}`}>
      <mesh geometry={body}><meshStandardMaterial vertexColors roughness={0.6} metalness={0.1} /></mesh>
      <mesh geometry={interior} visible={playerRiding}><meshStandardMaterial vertexColors roughness={0.9} /></mesh>
      <SignSprite text={`${route} BUS`} position={[0, 3.7, 0]} width={3.0} height={0.45} fontSize={64} />
    </group>
  );
}
