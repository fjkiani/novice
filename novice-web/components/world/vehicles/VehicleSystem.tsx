"use client";
/**
 * VehicleSystem.tsx — drivable Yellow Cabs + Citi-Bikes for CorridorWorld.
 *
 * Hop-in/hop-out state machine ported from swift502/Sketchbook (MIT):
 *   approach (findVehicleToEnter, Character.ts:596-671 — ClosestObjectFinder within
 *   a radius, driver seat + entry point) -> enter (EnteringVehicle, teleport onto the
 *   seat) -> drive -> exit anywhere (Car.ts:149-160 / Character.ts:758-768 — the
 *   character is dropped beside the vehicle). The bike is a doorless one-seater
 *   (Sketchbook skips door states for doorless seats), so F/tap/E enter it directly.
 * Drive physics: midnight-grid kinematic model (see kinematic.ts). Chase cam:
 *   midnight-grid updateCamera (index.html:855-873) — speed-scaled follow distance,
 *   speed-scaled FOV, building pushout when the corridor exposes pointBlocked.
 *
 * MOUNT (inside <Canvas>, after the walk player):
 *   <VehicleSystem playerRef={posRef} input={inputRef} chunkGrid={chunkApi}
 *                  onStateChange={cb} />
 *   <VehicleHud />                       // anywhere OUTSIDE the Canvas
 * Full contract: INTEGRATION.md next to this file.
 *
 * Test seams: window.__noviceVehicleState = { mode, speedKmh, vehicleId, pos }
 * (plus prompt/vehicle detail fields documented in INTEGRATION.md), updated every
 * frame; DOM prompt/button carry data-testid="vehicle-prompt" / "vehicle-hop-btn" /
 * "vehicle-speed-chip". __noviceDrawCalls keeps working: this component adds 6
 * InstancedMesh draw calls total (see INTEGRATION.md draw-call accounting).
 */
import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { useFrame, useThree } from "@react-three/fiber";
import {
  BIKE_TUNING,
  CAB_TUNING,
  type DriveState,
  type DriveTuning,
  makeDriveState,
  speedKmh,
  stepDrive,
} from "./kinematic";
import {
  buildBikeGeometry,
  buildCabGeometry,
  buildHaloGeometry,
  HALO_BIKE,
  HALO_CAB,
  makeHaloMaterial,
  makeSharedVehicleMaterial,
} from "./vehicleMeshes";
import { TrafficLights } from "./trafficLights";
import VEHICLE_PROPS from "./data/vehicleProps.json";

// ---------------------------------------------------------------------------
// Public API types (full contract in INTEGRATION.md)
// ---------------------------------------------------------------------------

/** Same {x, z} shape the walk controllers publish (ParkScene posRef, e2e walk.ts). */
export type PlayerPosRef = React.MutableRefObject<{ x: number; z: number }>;

/**
 * Movement intent ref, composed by the parent exactly like ParkScene composes its
 * keyboard + joystick into dx/dz: x = +1 right / -1 left, z = +1 back / -1 forward.
 * VehicleSystem reads it ONLY while mode !== "walk".
 */
export type VehicleInputRef = React.MutableRefObject<{ x: number; z: number }>;

/** Collision API the Corridor chunk grid is expected to expose. If `chunkGrid`
 * is null or lacks both methods, the system runs collision-free and logs one
 * console warning (integration risk R1 in INTEGRATION.md). */
export interface ChunkFootprint {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
}
export interface ChunkCollisionAPI {
  /** Building footprints (chunk AABBs) overlapping the query box. */
  queryFootprints?(minX: number, minZ: number, maxX: number, maxZ: number): ChunkFootprint[];
  /** Optional: does a circle at (x, z) with radius r intersect a building? */
  pointBlocked?(x: number, z: number, r: number): boolean | null;
}

export type VehicleMode = "walk" | "entering" | "drive" | "exiting" | "bike";

/** The locked seam shape. */
export interface VehicleSeam {
  mode: "walk" | "drive" | "bike";
  speedKmh: number;
  vehicleId: string | null;
  pos: { x: number; z: number };
  // --- extra detail fields (documented in INTEGRATION.md; safe to ignore) ---
  prompt: string | null;
  entering: boolean;
  exiting: boolean;
}

export interface VehicleSystemProps {
  /** Live player position from the walk controller. Written while driving so
   * chunk streaming / minimap follow the vehicle. */
  playerRef: PlayerPosRef;
  /** Optional explicit scene camera. When omitted, the R3F-provided camera is
   * used (same object SceneCanvas mounts). The chase cam touches it ONLY while
   * mode !== "walk"; on exit it restores the captured FOV. */
  camera?: THREE.Camera;
  /** Composed walk input ref (see VehicleInputRef). Read only while driving. */
  input: VehicleInputRef;
  /** Corridor chunk collision API (optional at first — see ChunkCollisionAPI). */
  chunkGrid?: ChunkCollisionAPI | null;
  /** Fired on every mode change (walk -> entering -> drive/bike -> exiting -> walk). */
  onStateChange?: (s: VehicleSeam) => void;
  /** Shift ALL vehicle/light placements (rare: only if the corridor spawn is
   * not at the Washington Sq Arch default). Defaults to { dx: 0, dz: 0 }. */
  vehiclesOffset?: { dx: number; dz: number };
}

interface VehicleDef {
  id: string;
  kind: "cab" | "bike";
  pos: [number, number];
  /** compass heading, deg east of north */
  headingDeg: number;
}

/** Parse vehicleProps.json entries with runtime validation (fail fast, no silent NaNs). */
function parseVehicles(raw: Array<{ id: string; kind: string; pos: number[]; headingDeg: number }>): VehicleDef[] {
  return raw.map((v) => {
    if (v.pos.length !== 2) throw new Error(`vehicleProps.json: ${v.id} pos must be [x, z]`);
    if (v.kind !== "cab" && v.kind !== "bike") throw new Error(`vehicleProps.json: ${v.id} has unknown kind ${v.kind}`);
    return { id: v.id, kind: v.kind, pos: [v.pos[0]!, v.pos[1]!], headingDeg: v.headingDeg };
  });
}

// ---------------------------------------------------------------------------
// Sketchbook-style state machine (Character.ts:596-700, ported, kinematic)
// ---------------------------------------------------------------------------

const HOP_RADIUS = 2.5; // walk within 2.5 m of a vehicle to get the prompt
const ENTER_TIME = 0.45; // s — walk-to-seat lerp (EnteringVehicle)
const EXIT_TIME = 0.3; // s — drive-to-curb lerp (ExitingVehicle)
const SEAT_BACK = 0.3; // m behind center for the cab driver seat
const EXIT_SIDE = 2.2; // m to the left of the vehicle when hopping out

type Phase = "walk" | "entering" | "drive" | "exiting";

export function VehicleSystem({ playerRef, camera: cameraProp, input, chunkGrid = null, onStateChange, vehiclesOffset }: VehicleSystemProps) {
  const sceneCamera = useThree((s) => s.camera); // never read during render — frame loop only
  const camera = cameraProp ?? sceneCamera;
  const vehicles = useMemo(() => {
    const off = vehiclesOffset ?? { dx: 0, dz: 0 };
    return parseVehicles(VEHICLE_PROPS.vehicles).map((v) => ({
      ...v,
      pos: [v.pos[0] + off.dx, v.pos[1] + off.dz] as [number, number],
      // rotation.y = PI - compassHeading (model faces local +z; north = -z)
      ry: Math.PI - (v.headingDeg * Math.PI) / 180,
    }));
  }, [vehiclesOffset]);

  // --- scene state (refs only; no per-frame React state) ---
  const simTime = useRef(0);
  const phase = useRef<Phase>("walk");
  const activeId = useRef<string | null>(null);
  const nearId = useRef<string | null>(null);
  const phaseT = useRef(0);
  const enterFrom = useRef(new THREE.Vector3());
  const states = useRef<Map<string, DriveState>>(new Map());
  const warnedNoChunkApi = useRef(false);
  const baseFov = useRef<number | null>(null);
  const camPos = useRef(new THREE.Vector3());
  const camLook = useRef(new THREE.Vector3());
  const camInit = useRef(false);
  const seam = useRef<VehicleSeam>({ mode: "walk", speedKmh: 0, vehicleId: null, pos: { x: 0, z: 0 }, prompt: null, entering: false, exiting: false });

  // --- mission wiring: novice:cab-boost (MissionLayer dispatches on knight-puzzle solve) ---
  const boostRef = useRef<{ until: number; mul: number } | null>(null);
  useEffect(() => {
    const onBoost = (e: Event) => {
      const d = (e as CustomEvent<{ until_epoch_ms?: number; speed_multiplier?: number }>).detail ?? {};
      const until = typeof d.until_epoch_ms === "number" ? d.until_epoch_ms : Date.now() + 60_000;
      const mul = typeof d.speed_multiplier === "number" && d.speed_multiplier > 0 ? d.speed_multiplier : 1.6;
      boostRef.current = { until, mul };
    };
    window.addEventListener("novice:cab-boost", onBoost);
    return () => window.removeEventListener("novice:cab-boost", onBoost);
  }, []);

  const tuning = (kind: string): DriveTuning => {
    if (kind !== "cab") return BIKE_TUNING;
    // Knight's-Tour Cab Dispatch boost: multiply the cab's top speed + accel
    // until the mission's boost window expires.
    const boost = boostRef.current;
    if (boost && Date.now() < boost.until) {
      return { ...CAB_TUNING, maxV: CAB_TUNING.maxV * boost.mul, accel: CAB_TUNING.accel * boost.mul };
    }
    return CAB_TUNING;
  };

  const stateOf = (id: string, v?: VehicleDef & { ry: number }) => {
    let s = states.current.get(id);
    if (!s && v) {
      s = makeDriveState(v.pos[0], v.pos[1], v.ry);
      states.current.set(id, s);
    }
    return s!;
  };

  // --- input: F / E toggle + tap event (Sketchbook F bind, Character.ts:118) ---
  useEffect(() => {
    const toggle = () => {
      if (phase.current === "walk") {
        if (nearId.current) {
          const v = vehicles.find((x) => x.id === nearId.current)!;
          phase.current = "entering";
          phaseT.current = 0;
          activeId.current = v.id;
          enterFrom.current.set(playerRef.current.x, 0, playerRef.current.z);
        }
      } else if (phase.current === "drive") {
        // hop out anywhere (Sketchbook exit: drop beside the vehicle)
        phase.current = "exiting";
        phaseT.current = 0;
      }
    };
    const onKey = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      if (k === "f" || k === "e") toggle();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("novice-vehicle-toggle", toggle);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("novice-vehicle-toggle", toggle);
    };
  }, [vehicles, playerRef]);

  // --- collision: AABB vs corridor chunk footprints (midnight-grid collideWorld idea) ---
  const collide = (s: DriveState, kind: "cab" | "bike") => {
    if (!chunkGrid || typeof chunkGrid.queryFootprints !== "function") {
      if (!warnedNoChunkApi.current) {
        warnedNoChunkApi.current = true;
        console.warn(
          "[VehicleSystem] chunkGrid.queryFootprints not provided — vehicles run collision-free. " +
            "Provide ChunkCollisionAPI (INTEGRATION.md §Collision) to enable building AABB collision."
        );
      }
      return;
    }
    const t = tuning(kind);
    const minX = s.x - t.halfWidth, maxX = s.x + t.halfWidth;
    const minZ = s.z - t.halfLength, maxZ = s.z + t.halfLength;
    const footprints = chunkGrid.queryFootprints(minX, minZ, maxX, maxZ) ?? [];
    for (const f of footprints) {
      if (maxX <= f.x0 || minX >= f.x1 || maxZ <= f.z0 || minZ >= f.z1) continue;
      // smallest-axis pushout (midnight-grid collideWorld pushout, :867-869 pattern)
      const pxLeft = f.x0 - maxX, pxRight = f.x1 - minX;
      const pzLeft = f.z0 - maxZ, pzRight = f.z1 - minZ;
      const m = Math.min(Math.abs(pxLeft), Math.abs(pxRight), Math.abs(pzLeft), Math.abs(pzRight));
      if (m === Math.abs(pxLeft)) s.x += pxLeft;
      else if (m === Math.abs(pxRight)) s.x += pxRight;
      else if (m === Math.abs(pzLeft)) s.z += pzLeft;
      else s.z += pzRight;
      s.vf *= 0.2; // dead stop against a wall, no bounce
      s.vl = 0;
      s.av = 0;
    }
  };

  // --- chase cam: midnight-grid updateCamera (index.html:855-873), speed-scaled ---
  const updateChaseCam = (s: DriveState, kind: "cab" | "bike", dt: number) => {
    const sp = Math.hypot(s.vf, s.vl);
    const camH = s.h;
    const dist = (kind === "bike" ? 5.4 : 8.2) + sp * 0.07;
    const height = (kind === "bike" ? 2.6 : 3.3) + sp * 0.012;
    const tx = s.x - Math.sin(camH) * dist;
    const tz = s.z - Math.cos(camH) * dist;
    const ty = height;
    const k = camInit.current ? Math.min(1, 9 * dt) : 1;
    camInit.current = true;
    camPos.current.lerp(new THREE.Vector3(tx, ty, tz), k);
    // keep the camera out of buildings when the corridor exposes pointBlocked
    if (chunkGrid && typeof chunkGrid.pointBlocked === "function") {
      const b = chunkGrid.pointBlocked(camPos.current.x, camPos.current.z, 0.8);
      if (b) camPos.current.set(s.x - Math.sin(camH) * (dist * 0.5), height + 1.2, s.z - Math.cos(camH) * (dist * 0.5));
    }
    camera.position.copy(camPos.current);
    camLook.current.set(s.x + Math.sin(camH) * 5, 1.3, s.z + Math.cos(camH) * 5);
    camera.lookAt(camLook.current);
    // speed FOV (baseFov captured on enter so the corridor's own FOV choice wins)
    if (baseFov.current == null && camera instanceof THREE.PerspectiveCamera) baseFov.current = camera.fov;
    if (baseFov.current != null && camera instanceof THREE.PerspectiveCamera) {
      const fov = baseFov.current + THREE.MathUtils.clamp(sp * 0.42, 0, 20);
      camera.fov += (fov - camera.fov) * Math.min(1, 4 * dt);
      camera.updateProjectionMatrix();
    }
  };

  // --- per-frame machine ---
  useFrame((_, rawDt) => {
    const dt = Math.min(0.1, rawDt);
    simTime.current += dt;
    const p = playerRef.current;
    let prompt: string | null = null;

    if (phase.current === "walk") {
      // find nearest rideable within HOP_RADIUS (Sketchbook ClosestObjectFinder, 10 m -> 2.5 m here)
      let best: (VehicleDef & { ry: number }) | null = null;
      let bestD = HOP_RADIUS;
      for (const v of vehicles) {
        const d = Math.hypot(p.x - v.pos[0], p.z - v.pos[1]);
        if (d < bestD) {
          bestD = d;
          best = v;
        }
      }
      nearId.current = best?.id ?? null;
      if (best) prompt = best.kind === "bike" ? "HOP IN — press F" : "HOP IN — press F";
      seam.current.speedKmh = 0;
    } else if (phase.current === "entering") {
      phaseT.current += dt;
      const v = vehicles.find((x) => x.id === activeId.current);
      if (!v) {
        phase.current = "walk";
      } else {
        const u = Math.min(1, phaseT.current / ENTER_TIME);
        const s = stateOf(v.id, v);
        p.x = THREE.MathUtils.lerp(enterFrom.current.x, s.x - Math.sin(s.h) * SEAT_BACK, u);
        p.z = THREE.MathUtils.lerp(enterFrom.current.z, s.z - Math.cos(s.h) * SEAT_BACK, u);
        if (u >= 1) {
          phase.current = "drive";
          camInit.current = false;
          baseFov.current = null;
        }
      }
      seam.current.speedKmh = 0;
    } else if (phase.current === "drive") {
      const v = vehicles.find((x) => x.id === activeId.current);
      if (!v) {
        phase.current = "walk";
      } else {
        const s = stateOf(v.id, v);
        const i = input.current ?? { x: 0, z: 0 };
        const kind = v.kind === "bike" ? "bike" : "cab";
        const intent = {
          throttle: -i.z, // walk convention: -z forward (ParkScene)
          steerIn: -i.x, // midnight-grid steer sense: +1 left
          handbrake: false, // keyboard space handled by parent brake mapping if desired
        };
        stepDrive(s, intent, tuning(kind), dt);
        collide(s, kind);
        p.x = s.x;
        p.z = s.z;
        seam.current.speedKmh = speedKmh(s);
        updateChaseCam(s, kind, dt);
      }
    } else if (phase.current === "exiting") {
      phaseT.current += dt;
      const v = vehicles.find((x) => x.id === activeId.current);
      if (!v) {
        phase.current = "walk";
      } else {
        const s = stateOf(v.id, v);
        const u = Math.min(1, phaseT.current / EXIT_TIME);
        // drop beside the driver door (left of the vehicle, Sketchbook exit)
        const exitX = s.x + Math.cos(s.h) * EXIT_SIDE;
        const exitZ = s.z - Math.sin(s.h) * EXIT_SIDE;
        p.x = THREE.MathUtils.lerp(s.x, exitX, u);
        p.z = THREE.MathUtils.lerp(s.z, exitZ, u);
        // vehicle keeps rolling to a stop (no driver)
        s.vf *= Math.max(0, 1 - 2.5 * dt);
        s.x += Math.sin(s.h) * s.vf * dt;
        s.z += Math.cos(s.h) * s.vf * dt;
        if (u >= 1) {
          phase.current = "walk";
          activeId.current = null;
          camInit.current = false;
          // restore the corridor's FOV on foot
          if (baseFov.current != null && camera instanceof THREE.PerspectiveCamera) {
            camera.fov = baseFov.current;
            camera.updateProjectionMatrix();
            baseFov.current = null;
          }
        }
      }
    }

    // --- publish the seam (every frame; cheap object mutation) ---
    const w = window as unknown as Record<string, unknown>;
    const mode: VehicleSeam["mode"] =
      phase.current === "drive" ? (vehicles.find((x) => x.id === activeId.current)?.kind === "bike" ? "bike" : "drive") : "walk";
    const next = seam.current;
    const changed = next.mode !== mode;
    next.mode = mode;
    next.speedKmh = seam.current.speedKmh;
    next.vehicleId = phase.current === "drive" ? activeId.current : phase.current === "walk" ? nearId.current : next.vehicleId;
    next.pos = { x: p.x, z: p.z };
    next.prompt = prompt;
    next.entering = phase.current === "entering";
    next.exiting = phase.current === "exiting";
    w.__noviceVehicleState = { ...next };
    if (changed) onStateChange?.({ ...next });
  });

  // --- render: 2 InstancedMeshes for vehicles, 1 for halos (+ 2 for signals) ---
  const cabGeo = useMemo(() => buildCabGeometry(), []);
  const bikeGeo = useMemo(() => buildBikeGeometry(), []);
  const haloGeo = useMemo(() => buildHaloGeometry(), []);
  const material = useMemo(() => makeSharedVehicleMaterial(), []);
  const haloMat = useMemo(() => makeHaloMaterial(), []);
  const cabRef = useRef<THREE.InstancedMesh>(null);
  const bikeRef = useRef<THREE.InstancedMesh>(null);
  const haloRef = useRef<THREE.InstancedMesh>(null);
  const cabs = useMemo(() => vehicles.filter((v) => v.kind === "cab"), [vehicles]);
  const bikes = useMemo(() => vehicles.filter((v) => v.kind === "bike"), [vehicles]);

  useEffect(() => {
    // static parked transforms (driving updates the same matrices per frame)
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    const place = (mesh: THREE.InstancedMesh | null, list: typeof vehicles) => {
      if (!mesh) return;
      list.forEach((v, i) => {
        e.set(0, v.ry, 0);
        q.setFromEuler(e);
        m.compose(new THREE.Vector3(v.pos[0], 0, v.pos[1]), q, new THREE.Vector3(1, 1, 1));
        mesh.setMatrixAt(i, m);
      });
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
    };
    place(cabRef.current, cabs);
    place(bikeRef.current, bikes);
    const halo = haloRef.current;
    if (halo) {
      const color = new THREE.Color();
      vehicles.forEach((v, i) => {
        e.set(0, 0, 0);
        q.setFromEuler(e);
        m.compose(new THREE.Vector3(v.pos[0], 0.06, v.pos[1]), q, new THREE.Vector3(1, 1, 1));
        halo.setMatrixAt(i, m);
        halo.setColorAt(i, color.set(v.kind === "bike" ? HALO_BIKE : HALO_CAB));
      });
      halo.instanceMatrix.needsUpdate = true;
      if (halo.instanceColor) halo.instanceColor.needsUpdate = true;
      halo.computeBoundingSphere();
    }
  }, [vehicles, cabs, bikes]);

  useFrame(({ clock }) => {
    // driving vehicles: refresh their instance matrices; halos pulse for the near one
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    const sync = (mesh: THREE.InstancedMesh | null, list: typeof vehicles) => {
      if (!mesh) return;
      list.forEach((v, i) => {
        const s = states.current.get(v.id);
        if (!s) return;
        e.set(0, s.h, 0);
        q.setFromEuler(e);
        m.compose(new THREE.Vector3(s.x, 0, s.z), q, new THREE.Vector3(1, 1, 1));
        mesh.setMatrixAt(i, m);
      });
      mesh.instanceMatrix.needsUpdate = true;
    };
    sync(cabRef.current, cabs);
    sync(bikeRef.current, bikes);
    const halo = haloRef.current;
    if (halo && nearId.current) {
      const idx = vehicles.findIndex((v) => v.id === nearId.current);
      if (idx >= 0) {
        const v = vehicles[idx]!;
        const s = states.current.get(v.id);
        const px = s ? s.x : v.pos[0];
        const pz = s ? s.z : v.pos[1];
        const pulse = 1 + 0.06 * Math.sin(clock.elapsedTime * 3);
        e.set(0, 0, 0);
        q.setFromEuler(e);
        m.compose(new THREE.Vector3(px, 0.06, pz), q, new THREE.Vector3(pulse, 1, pulse));
        halo.setMatrixAt(idx, m);
        halo.instanceMatrix.needsUpdate = true;
      }
    }
  });

  return (
    <>
      <instancedMesh ref={cabRef} args={[cabGeo, material, Math.max(cabs.length, 1)]} />
      <instancedMesh ref={bikeRef} args={[bikeGeo, material, Math.max(bikes.length, 1)]} />
      <instancedMesh ref={haloRef} args={[haloGeo, haloMat, vehicles.length]} />
      <TrafficLights simTimeRef={simTime} />
    </>
  );
}

/**
 * VehicleHud — DOM overlay (mount OUTSIDE the Canvas). Self-syncs from the
 * window seam at 10 Hz; renders the hop-in prompt, the big iPad tap button and
 * the km/h speed chip. All F/tap/E input reaches VehicleSystem through the
 * "novice-vehicle-toggle" window event or the keyboard, so no prop drilling.
 */
export function VehicleHud() {
  const [snap, setSnap] = useState<VehicleSeam | null>(null);
  useEffect(() => {
    const id = setInterval(() => {
      const w = window as unknown as { __noviceVehicleState?: VehicleSeam };
      setSnap(w.__noviceVehicleState ?? null);
    }, 100);
    return () => clearInterval(id);
  }, []);
  const s = snap;
  const near = !!s && !!s.prompt && s.mode === "walk";
  const driving = !!s && (s.mode === "drive" || s.mode === "bike");
  const toggle = () => window.dispatchEvent(new Event("novice-vehicle-toggle"));
  return (
    <>
      {near && (
        <div
          data-testid="vehicle-prompt"
          style={{
            position: "absolute", left: "50%", bottom: "24%", transform: "translateX(-50%)",
            color: "#fff", font: "16px 'Liberation Sans', sans-serif", fontWeight: 700,
            background: "rgba(8,10,20,0.62)", padding: "8px 14px", borderRadius: 999,
            border: "1px solid rgba(255,255,255,0.14)",
          }}
        >
          {s!.prompt}
        </div>
      )}
      {driving && (
        <div
          data-testid="vehicle-speed-chip"
          style={{
            position: "absolute", right: 18, top: 18, color: "#fff",
            font: "15px 'Liberation Sans', sans-serif", background: "rgba(8,10,20,0.62)",
            padding: "7px 12px", borderRadius: 999, border: "1px solid rgba(255,255,255,0.14)",
          }}
        >
          {Math.round(s!.speedKmh)} km/h
        </div>
      )}
      {(near || driving) && (
        <button
          data-testid="vehicle-hop-btn"
          onPointerDown={(e) => {
            e.preventDefault();
            toggle();
          }}
          style={{
            position: "absolute", right: 18, bottom: "18%", padding: "14px 22px",
            borderRadius: 16, border: "2px solid #FF9400", background: "rgba(8,10,20,0.72)",
            color: "#FF9400", font: "700 18px 'Liberation Sans', sans-serif", cursor: "pointer",
          }}
        >
          {driving ? "HOP OUT" : "HOP IN"}
        </button>
      )}
    </>
  );
}

