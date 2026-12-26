"use client";
/**
 * MissionLayer.tsx — Schools-child city missions for the CorridorWorld.
 *
 * Mount INSIDE the corridor Canvas (R3F). All world art is real-data-anchored:
 *   - 5 school campuses from NYC Open Data wg9x-4ke6 (saved payload, deduped,
 *     nearest the corridor spine) — gate + banner pole per campus.
 *   - Knight's Tour Cab Dispatch kiosk at 14 St-Union Sq (SYNTHESIS-verified
 *     MTA GTFS station coordinate).
 *   - Dashboard Trap Turbo pad at W 4 St-Wash Sq (same source).
 * All puzzles are real: Lichess CC0 slice (db/seed/lichess_puzzles_2000.csv)
 * and Stockfish depth-18-verified traps (db/seed/traps_verified.json). Nothing
 * calls Socrata/MTA at runtime — everything comes from the shipped
 * public/geodata/city_missions/city_missions_data.json.
 *
 * Draw-call budget (see INTEGRATION.md): 19 steady + <=1 transient prompt.
 *
 * Seams (all set on mount):
 *   __noviceCityMissionState() -> CityMissionSnapshot
 *   __noviceCityState()        -> same object (alias for the parent gate)
 *   __noviceCityMissionPressE()-> latches the interact input (e2e)
 * Events (window CustomEvents, consumed by Vehicles / Transit):
 *   "novice:cab-boost"        detail { until_epoch_ms, speed_multiplier, seconds }
 *   "novice:express-unlocked" detail { station, label }
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { Chess } from "chess.js";
import { SignSprite } from "@/components/SubwayStairs";
import { distXZ } from "./geo";
import { setMissionActions, setMissionHud, type PuzzleSession } from "./missionStore";
import {
  loadCityMissionData, pickDaily,
  type CityMissionData, type SchoolAnchor,
} from "./missionData";

// --- public API -----------------------------------------------------------------

export type CityMissionKind = "school_banner" | "knights_tour_cab" | "dashboard_trap_turbo";

export interface ActiveMission {
  kind: CityMissionKind;
  anchorId: string;      // school_id | "cab_dispatch" | "trap_turbo"
  title: string;
}

export interface CityMissionSnapshot {
  claimedSchools: string[];      // school_ids with a claimed banner
  activeMission: ActiveMission | null;
  cabBoostUntil: number | null;  // epoch ms (60 s after the knight puzzle)
  expressUnlocked: boolean;
  lastPayoutCoins: number | null;
  syncError: string | null;      // honest persistence failure, never silent
  dataLoaded: boolean;
}

/** Corridor walk-controller contract: set `interact = true` on a press-E /
 * tap-interact edge. MissionLayer consumes (latches) it. */
export interface MissionInput { interact?: boolean }

export interface MissionLayerProps {
  playerRef: React.MutableRefObject<{ x: number; z: number }>;
  input: React.MutableRefObject<MissionInput>;
  onMissionChange?: (s: CityMissionSnapshot) => void;
  /** Optional: kid profile for server persistence. Falls back to the
   * ?childId= URL param read in useEffect (house/page.tsx pattern — never
   * during render). Without a child id, missions stay playable locally and
   * the seam reports syncError "no child id" on claim attempts. */
  childId?: string;
}

export const CAB_BOOST_EVENT = "novice:cab-boost";
export const EXPRESS_UNLOCKED_EVENT = "novice:express-unlocked";

const PROXIMITY_M = 3.0;
const NEUTRAL_BANNER = "#8a8a8a";
/** Same palette as TurfFlag (Phylo crew colors). */
const CREW_COLORS = ["#0279EE", "#FD9BED", "#E9ED4C", "#FF9400", "#75A025"];
const PROMPT_CYAN = "#3be8ff";

// --- world pieces ---------------------------------------------------------------

/** Merged gate + pole geometry, built ONCE and shared by all 5 campuses
 * (same geometry + shared material across campuses: 5 meshes, 5 draw calls). */
function useGateGeometry(): THREE.BufferGeometry | null {
  return useMemo(() => {
    const parts: THREE.BufferGeometry[] = [];
    const box = (w: number, h: number, d: number, x: number, y: number, z: number) => {
      const g = new THREE.BoxGeometry(w, h, d);
      g.translate(x, y, z);
      parts.push(g);
    };
    box(0.22, 2.4, 0.22, -1.1, 1.2, 0);   // west post
    box(0.22, 2.4, 0.22, 1.1, 1.2, 0);    // east post
    box(2.6, 0.24, 0.24, 0, 2.4, 0);      // lintel
    box(0.1, 4.6, 0.1, 0, 2.3, 0.55);     // banner pole (behind the gate)
    box(1.6, 0.12, 0.5, 0, 0.06, 0);      // step plinth
    return mergeGeometries(parts, false);
  }, []);
}

const GATE_COLOR = "#2a2f38";

function SchoolCampus({
  school, claimed, crewColor, near,
}: {
  school: SchoolAnchor;
  claimed: boolean;
  crewColor: string;
  near: boolean;
}) {
  const gateGeo = useGateGeometry();
  const banner = useRef<THREE.Mesh>(null);
  useFrame((_, dt) => {
    // banner "flip": swing the banner a half-turn when the school is claimed
    const target = claimed ? Math.PI : 0;
    if (banner.current && Math.abs(banner.current.rotation.y - target) > 0.01) {
      const cur = banner.current.rotation.y;
      const step = dt * 6;
      banner.current.rotation.y = cur < target
        ? Math.min(target, banner.current.rotation.y + step)
        : Math.max(target, banner.current.rotation.y - step);
    }
  });
  if (!gateGeo) return null;
  return (
    <group position={[school.enu.x, 0, school.enu.z]} data-testid={`school-campus-${school.school_id}`}>
      <mesh geometry={gateGeo} castShadow>
        <meshStandardMaterial color={GATE_COLOR} roughness={0.8} />
      </mesh>
      {/* banner plane (own material: per-campus color) */}
      <mesh ref={banner} position={[0, 3.9, 0.55]} castShadow>
        <planeGeometry args={[1.7, 1.0]} />
        <meshStandardMaterial
          color={claimed ? crewColor : NEUTRAL_BANNER}
          emissive={claimed ? crewColor : "#000000"}
          emissiveIntensity={claimed ? 0.35 : 0}
          side={THREE.DoubleSide}
        />
      </mesh>
      <SignSprite text={claimed ? school.location_name : `${school.location_name} — unclaimed`}
        color={claimed ? crewColor : "#ffe066"}
        position={[0, 5.2, 0.55]} width={4.6} height={0.62} fontSize={40} />
      {near && !claimed && (
        <SignSprite text="press E — claim your school" color={PROMPT_CYAN}
          position={[0, 3.1, 0.55]} width={3.0} height={0.5} fontSize={52} />
      )}
    </group>
  );
}

function KioskMarker({ x, z, label, near, color }: { x: number; z: number; label: string; near: boolean; color: string }) {
  const geo = useMemo(() => {
    const parts: THREE.BufferGeometry[] = [];
    const base = new THREE.CylinderGeometry(0.55, 0.7, 1.0, 10); base.translate(0, 0.5, 0); parts.push(base);
    const post = new THREE.BoxGeometry(0.12, 2.2, 0.12); post.translate(0, 1.1, 0); parts.push(post);
    return mergeGeometries(parts, false);
  }, []);
  if (!geo) return null;
  return (
    <group position={[x, 0, z]}>
      <mesh geometry={geo} castShadow>
        <meshStandardMaterial color={GATE_COLOR} roughness={0.7} />
      </mesh>
      <SignSprite text={label} color={color} position={[0, 2.9, 0]} width={3.4} height={0.55} fontSize={46} />
      {near && <SignSprite text="press E" color={PROMPT_CYAN} position={[0, 2.2, 0]} width={1.6} height={0.4} fontSize={56} />}
    </group>
  );
}

function TrapPad({ x, z, label, near }: { x: number; z: number; label: string; near: boolean }) {
  return (
    <group position={[x, 0, z]}>
      <mesh position={[0, 0.03, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <circleGeometry args={[2.2, 24]} />
        <meshStandardMaterial color="#9c3b4a" emissive="#ff5d6c" emissiveIntensity={0.25} />
      </mesh>
      <SignSprite text={label} color="#ff5d6c" position={[0, 2.4, 0]} width={3.6} height={0.55} fontSize={44} />
      {near && <SignSprite text="press E" color={PROMPT_CYAN} position={[0, 1.7, 0]} width={1.6} height={0.4} fontSize={56} />}
    </group>
  );
}

// --- puzzle overlay (DOM portal, 0 WebGL draw calls — TacticalBoard is SVG) ------

// --- the layer --------------------------------------------------------------------

const EMPTY_SNAPSHOT: CityMissionSnapshot = {
  claimedSchools: [], activeMission: null, cabBoostUntil: null,
  expressUnlocked: false, lastPayoutCoins: null, syncError: null, dataLoaded: false,
};

export function MissionLayer({ playerRef, input, onMissionChange, childId }: MissionLayerProps) {
  const [data, setData] = useState<CityMissionData | null>(null);
  const [dataError, setDataError] = useState<string | null>(null);
  const [claimed, setClaimed] = useState<string[]>([]);
  const [active, setActive] = useState<ActiveMission | null>(null);
  const [session, setSession] = useState<PuzzleSession | null>(null);
  const [statusMsg, setStatusMsg] = useState("");
  const [nearId, setNearId] = useState<string | null>(null);
  const [cabBoostUntil, setCabBoostUntil] = useState<number | null>(null);
  const [expressUnlocked, setExpressUnlocked] = useState(false);
  const [lastPayout, setLastPayout] = useState<number | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [resolvedChildId, setResolvedChildId] = useState<string>(childId ?? "");

  const sessionRef = useRef<PuzzleSession | null>(null);
  const activeRef = useRef<ActiveMission | null>(null);
  const nearRef = useRef<string | null>(null);
  const snapshotRef = useRef<CityMissionSnapshot>({ ...EMPTY_SNAPSHOT });

  // childId: prop wins; else the URL param (useEffect — never during render)
  useEffect(() => {
    if (childId) { setResolvedChildId(childId); return; }
    try {
      const q = new URLSearchParams(window.location.search);
      setResolvedChildId(q.get("childId") ?? "");
    } catch { /* no window (SSR safety); missions stay local-only */ }
  }, [childId]);

  // data + server-truth claim state on mount
  useEffect(() => {
    let alive = true;
    loadCityMissionData()
      .then((d) => { if (alive) setData(d); })
      .catch((e) => { if (alive) setDataError(String(e)); });
    return () => { alive = false; };
  }, []);

  // pull server-truth state when a child id exists
  useEffect(() => {
    if (!resolvedChildId) return;
    let alive = true;
    fetch(`/api/city/missions?child_id=${encodeURIComponent(resolvedChildId)}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`missions ${r.status}`))))
      .then((body: { claimed_schools?: { school_id: string }[]; missions?: Record<string, { payload?: Record<string, unknown> }> }) => {
        if (!alive) return;
        if (body.claimed_schools) setClaimed(body.claimed_schools.map((c) => c.school_id));
        const cab = body.missions?.knights_tour_cab?.payload?.cab_boost_until;
        if (typeof cab === "string") {
          const until = Date.parse(cab);
          if (!Number.isNaN(until) && until > Date.now()) setCabBoostUntil(until);
        }
        if (body.missions?.dashboard_trap_turbo?.payload?.express_unlocked === true) setExpressUnlocked(true);
      })
      .catch(() => { /* honest local fallback: seam keeps server state unknown */ });
    return () => { alive = false; };
  }, [resolvedChildId]);

  // publish the seam snapshot on every change
  useEffect(() => {
    const snap: CityMissionSnapshot = {
      claimedSchools: [...claimed],
      activeMission: active,
      cabBoostUntil,
      expressUnlocked,
      lastPayoutCoins: lastPayout,
      syncError,
      dataLoaded: !!data,
    };
    snapshotRef.current = snap;
    onMissionChange?.(snap);
  }, [claimed, active, cabBoostUntil, expressUnlocked, lastPayout, syncError, data, onMissionChange]);

  // test seams (mount once)
  useEffect(() => {
    const w = window as unknown as Record<string, unknown>;
    w.__noviceCityMissionState = () => ({
      ...snapshotRef.current,
      claimedSchools: [...snapshotRef.current.claimedSchools],
    });
    w.__noviceCityState = w.__noviceCityMissionState; // alias for the parent gate
    w.__noviceCityMissionPressE = () => { input.current.interact = true; };
  }, [input]);

  const crewColor = useMemo(() => {
    if (!resolvedChildId) return CREW_COLORS[0] as string;
    const digits = resolvedChildId.replace(/\D/g, "");
    const n = parseInt(digits.slice(-6) || "0", 10) || digits.length;
    return CREW_COLORS[n % CREW_COLORS.length] as string;
  }, [resolvedChildId]);

  // anchor list (real coordinates only, from the shipped payload slice)
  const anchors = useMemo(() => {
    if (!data) return [];
    const list: { id: string; kind: CityMissionKind; x: number; z: number; title: string }[] = [];
    for (const s of data.schools) {
      list.push({ id: s.school_id, kind: "school_banner", x: s.enu.x, z: s.enu.z, title: `Claim your school's banner — ${s.location_name}` });
    }
    list.push({ id: "cab_dispatch", kind: "knights_tour_cab", x: data.knight_tour.anchor.enu.x, z: data.knight_tour.anchor.enu.z, title: "Knight's Tour Cab Dispatch" });
    list.push({ id: "trap_turbo", kind: "dashboard_trap_turbo", x: data.dashboard_trap.anchor.enu.x, z: data.dashboard_trap.anchor.enu.z, title: "Dashboard Trap Turbo" });
    return list;
  }, [data]);

  // proximity (200 ms tick — ProximityPad pattern, no per-frame React state)
  useEffect(() => {
    const t = setInterval(() => {
      const p = playerRef.current;
      if (!p || anchors.length === 0) { if (nearRef.current) { nearRef.current = null; setNearId(null); } return; }
      let best: string | null = null;
      let bestD = Infinity;
      for (const a of anchors) {
        const d = distXZ(p, { x: a.x, z: a.z });
        if (d < PROXIMITY_M && d < bestD) { bestD = d; best = a.id; }
      }
      if (best !== nearRef.current) { nearRef.current = best; setNearId(best); }
    }, 200);
    return () => clearInterval(t);
  }, [anchors, playerRef]);

  // interact latch + cab-boost expiry, per frame
  useFrame(() => {
    if (input.current.interact) {
      input.current.interact = false;
      if (!activeRef.current && nearRef.current) {
        const a = anchors.find((x) => x.id === nearRef.current);
        if (a) openMission(a.kind, a.id, a.title);
      }
    }
    if (cabBoostUntil !== null && Date.now() > cabBoostUntil) setCabBoostUntil(null);
  });

  // --- opening a mission: build a real puzzle session -----------------------------

  function openMission(kind: CityMissionKind, anchorId: string, title: string) {
    if (!data) return;
    let ps: PuzzleSession | null = null;
    if (kind === "school_banner") {
      const school = data.schools.find((s) => s.school_id === anchorId);
      if (!school || claimed.includes(anchorId)) return;
      const p = pickDaily(data.school_banner.puzzles);
      const board = new Chess(p.fen_before);
      board.move({ from: p.setup_move_uci.slice(0, 2), to: p.setup_move_uci.slice(2, 4), promotion: "q" }); // opponent's blunder, auto-played (repo 004 pattern)
      ps = {
        kind, anchorId, title, board, contentId: p.puzzle_id,
        kidMoves: p.solution_uci.filter((_, i) => i % 2 === 0),
        oppMoves: p.solution_uci.filter((_, i) => i % 2 === 1),
        step: 0, fen: board.fen(),
        source: `Lichess CC0 puzzle ${p.puzzle_id} (rating ${p.rating})`,
      };
      setStatusMsg("Find the mate in 1 to claim the banner.");
    } else if (kind === "knights_tour_cab") {
      const p = pickDaily(data.knight_tour.puzzles);
      const board = new Chess(p.fen_before);
      board.move({ from: p.setup_move_uci.slice(0, 2), to: p.setup_move_uci.slice(2, 4), promotion: "q" });
      ps = {
        kind, anchorId, title, board, contentId: p.puzzle_id,
        kidMoves: p.solution_uci.filter((_, i) => i % 2 === 0),
        oppMoves: p.solution_uci.filter((_, i) => i % 2 === 1),
        step: 0, fen: board.fen(),
        source: `Lichess CC0 knightEndgame ${p.puzzle_id} (rating ${p.rating})`,
      };
      setStatusMsg(`Ride the knight line to boost your cab ${data.knight_tour.boost_seconds}s.`);
    } else {
      const t = pickDaily(data.dashboard_trap.traps);
      const board = new Chess(t.punish_fen); // watch phase already replayed (repo trap pattern)
      ps = {
        kind, anchorId, title, board, contentId: t.trap_id,
        kidMoves: [t.punish_uci], oppMoves: [], step: 0, fen: board.fen(),
        source: `${t.name} — Stockfish depth ${t.verify_depth} verified trap`,
      };
      setStatusMsg(`The opponent just blundered into ${t.name}. Land the punish move.`);
    }
    if (!ps) return;
    sessionRef.current = ps;
    setSession(ps);
    const am = { kind, anchorId, title };
    activeRef.current = am;
    setActive(am);
  }

  function closeMission() {
    sessionRef.current = null;
    setSession(null);
    activeRef.current = null;
    setActive(null);
  }

  // --- move handling (client validates; the server re-verifies on complete) -------

  const onMove = (from: string, to: string): boolean => {
    const s = sessionRef.current ?? session;
    if (!s) return false;
    const uci = `${from}${to}`;
    const expected = s.kidMoves[s.step];
    if (!expected || uci !== expected) return false; // wrong move: board rejects
    let board: Chess;
    try {
      const mv = s.board.move({ from, to, promotion: "q" });
      if (!mv) return false;
      board = s.board;
    } catch {
      return false;
    }
    const nextStep = s.step + 1;
    if (nextStep >= s.kidMoves.length) {
      // line complete -> solve
      sessionRef.current = { ...s, board, step: nextStep, fen: board.fen() };
      void solveMission(s);
      return true;
    }
    // auto-play the stored opponent reply (missions.py vault pattern)
    const opp = s.oppMoves[s.step];
    if (opp) {
      try { board.move({ from: opp.slice(0, 2), to: opp.slice(2, 4), promotion: "q" }); } catch { /* stored reply is engine-verified */ }
    }
    const next = { ...s, board, step: nextStep, fen: board.fen() };
    sessionRef.current = next;
    setSession(next);
    setStatusMsg(nextStep === s.kidMoves.length - 1 ? "One move to go." : "Keep the line going.");
    return true;
  };

  // --- solving ----------------------------------------------------------------------

  async function solveMission(s: PuzzleSession) {
    const d = data;
    if (!d) return;
    if (s.kind === "school_banner") {
      setClaimed((prev) => (prev.includes(s.anchorId) ? prev : [...prev, s.anchorId]));
      closeMission();
      if (!resolvedChildId) { setSyncError("banner not saved — no child id"); return; }
      try {
        const res = await fetch(`/api/city/schools/${encodeURIComponent(s.anchorId)}/claim`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ child_id: resolvedChildId, crew_color: crewColor }),
        });
        if (!res.ok) throw new Error(`claim ${res.status}`);
        const body = (await res.json()) as { coins_awarded: number; already_claimed: boolean };
        setLastPayout(body.coins_awarded);
        setSyncError(null);
      } catch (e) {
        setSyncError(`banner claim could not be saved (${String(e)})`);
      }
      return;
    }

    if (s.kind === "knights_tour_cab") {
      const until = Date.now() + d.knight_tour.boost_seconds * 1000;
      setCabBoostUntil(until);
      window.dispatchEvent(new CustomEvent(CAB_BOOST_EVENT, {
        detail: { until_epoch_ms: until, speed_multiplier: d.knight_tour.speed_multiplier, seconds: d.knight_tour.boost_seconds },
      }));
      closeMission();
      void persistComplete("knights_tour_cab", s);
      return;
    }

    // dashboard_trap_turbo
    setExpressUnlocked(true);
    window.dispatchEvent(new CustomEvent(EXPRESS_UNLOCKED_EVENT, {
      detail: { station: d.dashboard_trap.anchor.station, label: d.dashboard_trap.anchor.label },
    }));
    closeMission();
    void persistComplete("dashboard_trap_turbo", s);
  }

  async function persistComplete(missionKey: "knights_tour_cab" | "dashboard_trap_turbo", s: PuzzleSession) {
    if (!resolvedChildId) { setSyncError("mission not saved — no child id"); return; }
    try {
      const res = await fetch("/api/city/missions/complete", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ child_id: resolvedChildId, mission_key: missionKey, content_id: s.contentId, moves: s.kidMoves }),
      });
      if (!res.ok) throw new Error(`complete ${res.status}`);
      const body = (await res.json()) as { coins_awarded: number; already_completed: boolean };
      setLastPayout(body.coins_awarded);
      setSyncError(null);
    } catch (e) {
      setSyncError(`mission payout not saved (${String(e)})`);
    }
  }

  // --- DOM surfaces live in MissionHud (outside the Canvas) via missionStore ---
  // Actions are re-registered every render so the HUD always calls the
  // freshest closures; the HUD snapshot is pushed only on real state changes.
  useEffect(() => {
    setMissionActions({ move: onMove, close: closeMission });
    return () => { setMissionActions(null); };
  });

  const nearLabel = data ? (() => {
    const a = anchors.find((x) => x.id === nearId);
    if (!a) return null;
    if (a.kind === "school_banner") return claimed.includes(a.id) ? null : `${a.title} — press E`;
    if (a.kind === "knights_tour_cab") return cabBoostUntil ? `Cab boost active — ${a.title}` : `${a.title} — press E`;
    return expressUnlocked ? `Express unlocked — ${a.title}` : `${a.title} — press E`;
  })() : null;

  useEffect(() => {
    setMissionHud({
      loading: !data && !dataError,
      dataError,
      nearLabel: session ? null : nearLabel,
      session,
      statusMsg,
    });
  }, [data, dataError, nearLabel, session, statusMsg]);

  // canvas side renders markers only; DOM (chip / overlay / error note) is MissionHud's
  if (!data) return null;

  return (
    <>
      {data.schools.map((s) => (
        <SchoolCampus key={s.school_id} school={s}
          claimed={claimed.includes(s.school_id)}
          crewColor={crewColor}
          near={nearId === s.school_id && !claimed.includes(s.school_id)} />
      ))}
      <KioskMarker x={data.knight_tour.anchor.enu.x} z={data.knight_tour.anchor.enu.z}
        label="Cab Dispatch" near={nearId === "cab_dispatch"} color="#75A025" />
      <TrapPad x={data.dashboard_trap.anchor.enu.x} z={data.dashboard_trap.anchor.enu.z}
        label="Trap Turbo" near={nearId === "trap_turbo"} />

    </>
  );
}

export default MissionLayer;
