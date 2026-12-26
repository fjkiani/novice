/**
 * CityPlayer.tsx — walk controller + GTA-style chase camera for /city.
 * Re-authored from the repo's own patterns (ParkScene ParkPlayer/ChaseCam):
 * WASD/arrows + VirtualJoystick (screen-up = -z = north, matching
 * __noviceWalkerPos in e2e/walk.ts), fixed-north camera yaw so controls stay
 * screen-relative. No Colyseus room here: /city is an offline single-player
 * world; the seam window.__noviceWalkerPos is published every frame exactly
 * like the other routes so the e2e walker helper works unchanged.
 *
 * No building collision yet (see report limitations): the walk controller is
 * unobstructed; per-building AABB push-out is a follow-up using per-chunk
 * geometry.
 */
import { useEffect, useRef } from "react";
import * as THREE from "three";
import { useFrame, useThree } from "@react-three/fiber";
import { AvatarFigure } from "@/components/AvatarFigure";
import type { InteractRefValue, PlayerState, WalkInputRefValue } from "./types";

const WALK_SPEED = 4.2; // m/s — same as ParkScene

/**
 * Control lock: while the Vehicles child is driving (mode !== "walk") or the
 * Transit child is off-street (stairs / turnstile / train / bus), THEY own the
 * player position + camera; the walk controller stands down (integration
 * contracts in the Vehicles/Transit INTEGRATION.md files).
 */
function controlLocked(): boolean {
  const w = window as unknown as {
    __noviceVehicleState?: { mode?: string };
    __noviceTransitState?: { mode?: string };
  };
  if (w.__noviceVehicleState && w.__noviceVehicleState.mode !== "walk") return true;
  if (w.__noviceTransitState && w.__noviceTransitState.mode !== "street") return true;
  return false;
}

export function CityPlayer({
  playerRef,
  joyVecRef,
  inputRef,
  interactRef,
  spawn,
  displayName,
}: {
  playerRef: React.MutableRefObject<PlayerState>;
  joyVecRef: React.MutableRefObject<{ x: number; z: number }>;
  /** composed walk intent — published every frame for VehicleSystem */
  inputRef: React.MutableRefObject<WalkInputRefValue>;
  /** press-E edge — set here, latched by MissionLayer / edge-detected by Transit */
  interactRef: React.MutableRefObject<InteractRefValue>;
  spawn: { x: number; z: number; heading: number };
  displayName: string;
}) {
  const keys = useRef<Record<string, boolean>>({});
  const group = useRef<THREE.Group>(null);
  const initialized = useRef(false);

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      keys.current[e.key.toLowerCase()] = true;
      // press-E interact edge for the mission/transit systems (they latch it)
      if (e.key.toLowerCase() === "e") interactRef.current.interact = true;
    };
    const up = (e: KeyboardEvent) => { keys.current[e.key.toLowerCase()] = false; };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
    };
  }, [interactRef]);

  useFrame((_, dt) => {
    const k = keys.current;
    const j = joyVecRef.current;
    let dx = (k["d"] || k["arrowright"] ? 1 : 0) - (k["a"] || k["arrowleft"] ? 1 : 0) + j.x;
    let dz = (k["s"] || k["arrowdown"] ? 1 : 0) - (k["w"] || k["arrowup"] ? 1 : 0) + j.z;
    const p = playerRef.current;
    if (!initialized.current) {
      p.x = spawn.x;
      p.z = spawn.z;
      p.heading = spawn.heading;
      initialized.current = true;
    }
    // publish the composed walk intent EVERY frame (VehicleSystem reads it
    // while driving; it composes keys + joystick exactly like ParkScene)
    if (dx !== 0 || dz !== 0) {
      const len = Math.hypot(dx, dz);
      inputRef.current.x = dx / len;
      inputRef.current.z = dz / len;
    } else {
      inputRef.current.x = 0;
      inputRef.current.z = 0;
    }
    if ((dx !== 0 || dz !== 0) && !controlLocked()) {
      p.x += dx * WALK_SPEED * dt;
      p.z += dz * WALK_SPEED * dt;
      p.heading = Math.atan2(dx, dz);
    }
    if (group.current) {
      group.current.position.set(p.x, p.y ?? 0, p.z);
      group.current.rotation.y = p.heading;
      (window as unknown as Record<string, unknown>).__noviceWalkerPos = { x: p.x, z: p.z };
    }
  });

  return (
    <group ref={group}>
      <AvatarFigure position={[0, 0, 0]} heading={0} colorKey="ocean" label={displayName} />
    </group>
  );
}

/** Chase cam: fixed north yaw, spring-follow via exponential lerp (ParkScene pattern).
 *  Stands down while Vehicles/Transit own the camera (their chase cams take over). */
export function CityChaseCam({ playerRef }: { playerRef: React.MutableRefObject<PlayerState> }) {
  const { camera } = useThree();
  const first = useRef(true);
  const want = useMemoVec();
  const look = useMemoVec();
  useFrame((_, dt) => {
    if (controlLocked()) {
      first.current = true; // re-snapping after the ride hands control back
      return;
    }
    const p = playerRef.current;
    want.set(p.x + 1.2, 3.8, p.z + 6.2);
    const a = first.current ? 1 : 1 - Math.exp(-Math.min(dt, 0.1) * 6);
    camera.position.lerp(want, a);
    look.set(camera.position.x - 1.2, 1.2, camera.position.z - 16.2);
    camera.lookAt(look);
    if (first.current) {
      const pc = camera as THREE.PerspectiveCamera;
      pc.fov = 60;
      pc.updateProjectionMatrix();
      first.current = false;
    }
  });
  return null;
}

function useMemoVec() {
  return useRef(new THREE.Vector3()).current;
}
