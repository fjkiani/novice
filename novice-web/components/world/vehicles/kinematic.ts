/**
 * kinematic.ts — pure-math drive model + traffic-light phase logic. No React, no three.js.
 *
 * PORT SOURCES (all MIT, verified in Phase 5A audit — see sources/nyc_open_world/):
 *  - mikenevermiss/midnight-grid index.html:429-448  -> throttle falloff, bicycle-model yaw
 *    (yaw = vf/2.6*tan(ang)), yaw-rate cap (GRIP/max(|vf|,5)), lateral-grip clamp.
 *  - midnight-grid index.html:356-384                -> TL={G:11,Y:2,AR:1} signal phases,
 *    sigPhase/lightState as pure functions of sim time with per-intersection offsets,
 *    instanced-bulb dirty-flag update (the React port lives in trafficLights.tsx).
 * Constants are the audited originals except MAXV/accel, which are retuned per vehicle
 * kind for a kid-scale Manhattan (cab 52 km/h, bike 27 km/h hard caps — midnight-grid's
 * 46 m/s arcade top speed would cross a Manhattan block per second).
 *
 * Conventions (match the corridor ENU frame from SYNTHESIS.md):
 *  - x = east (m), z = south (m); north = -z.
 *  - Vehicle heading h is stored in three.js rotation.y semantics: the model is built
 *    facing local +z, so the world forward vector is (sin h, cos h).
 */

export interface DriveTuning {
  /** top forward speed, m/s */
  maxV: number;
  /** lateral grip (max sideways velocity cancellation per second), m/s^2 */
  grip: number;
  /** forward acceleration base, m/s^2 (midnight-grid 11.5) */
  accel: number;
  /** reverse acceleration cap, m/s^2 (midnight-grid -9) */
  brakeRev: number;
  /** half extents for collision AABB */
  halfWidth: number;
  halfLength: number;
}

export const CAB_TUNING: DriveTuning = {
  maxV: 14.5, // 52 km/h
  grip: 17, // midnight-grid GRIP (index.html:422)
  accel: 10.0,
  brakeRev: -9,
  halfWidth: 0.98,
  halfLength: 2.35,
};

export const BIKE_TUNING: DriveTuning = {
  maxV: 7.5, // 27 km/h
  grip: 21,
  accel: 6.5,
  brakeRev: -6,
  halfWidth: 0.35,
  halfLength: 1.0,
};

export interface DriveState {
  /** position, meters, corridor ENU */
  x: number;
  z: number;
  /** heading, radians, rotation.y semantics (model faces local +z) */
  h: number;
  /** forward velocity, m/s (signed) */
  vf: number;
  /** lateral velocity, m/s (signed) */
  vl: number;
  /** smoothed steering input, -1..1 */
  steer: number;
  /** angular velocity, rad/s */
  av: number;
}

export function makeDriveState(x: number, z: number, h: number): DriveState {
  return { x, z, h, vf: 0, vl: 0, steer: 0, av: 0 };
}

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);

export interface DriveIntent {
  /** +1 forward key, -1 back key, 0 coast */
  throttle: number;
  /** +1 left, -1 right (midnight-grid steering sense), 0 straight */
  steerIn: number;
  /** handbrake / bike squeeze-brake */
  handbrake: boolean;
}

/**
 * One fixed-step kinematic update. Port of midnight-grid updatePlayer
 * (index.html:429-448): no physics engine — throttle falloff, bicycle-model
 * yaw with a grip-scaled yaw-rate cap, and a lateral-grip velocity clamp.
 * Returns the new state (mutates `s` and returns it for chaining).
 */
export function stepDrive(s: DriveState, intent: DriveIntent, t: DriveTuning, dt: number): DriveState {
  const sinH = Math.sin(s.h);
  const cosH = Math.cos(s.h);

  // ---- longitudinal: throttle falloff + engine braking (index.html:429-435)
  let a = 0;
  if (intent.throttle > 0) {
    if (s.vf < -1) a = 22; // braking out of reverse
    else a = t.accel * (1 - Math.pow(clamp(s.vf / t.maxV, 0, 1), 2));
  } else if (intent.throttle < 0) {
    if (s.vf > 1) a = -25; // service brake
    else a = s.vf > -t.maxV * 0.3 ? t.brakeRev : 0; // reverse
  } else {
    a = -Math.sign(s.vf) * Math.min(Math.abs(s.vf) / dt, 1.3 + Math.abs(s.vf) * 0.035); // coast down
  }
  if (intent.handbrake) a -= Math.sign(s.vf) * Math.min(Math.abs(s.vf) / dt, 6);
  a -= Math.sign(s.vf) * Math.min(Math.abs(s.vf) / dt, Math.abs(s.vl) * 0.4); // slide scrub
  if (intent.handbrake && intent.throttle > 0) a *= 0.55;
  s.vf += a * dt;

  // ---- steering: speed-inverse steer angle + yaw-rate cap (index.html:437-445)
  s.steer += (intent.steerIn - s.steer) * Math.min(1, (intent.steerIn === 0 ? 10 : 6.5) * dt);
  const ang = (0.58 / (1 + Math.abs(s.vf) / 13)) * s.steer;
  let yaw = (s.vf / 2.6) * Math.tan(ang);
  const cap = (t.grip * (intent.handbrake ? 1.9 : 1.18)) / Math.max(Math.abs(s.vf), 5);
  yaw = clamp(yaw, -cap, cap);
  s.av += (yaw - s.av) * Math.min(1, (intent.handbrake ? 5 : 9) * dt);
  s.h += s.av * dt;

  // ---- lateral grip: tyres cancel sideways velocity over grip m/s (index.html:446-448+)
  let g = intent.handbrake ? 4.5 : t.grip;
  if (Math.abs(s.vl) > 5.5 && !intent.handbrake) g *= 0.62;
  s.vl -= clamp(s.vl, -g * dt, g * dt);

  // integrate
  s.x += (sinH * s.vf - cosH * s.vl) * dt;
  s.z += (cosH * s.vf + sinH * s.vl) * dt;
  return s;
}

/** Decompose a world velocity into the drive state's forward/lateral axes. */
export function worldToForwardLateral(s: DriveState, vx: number, vz: number): { vf: number; vl: number } {
  const sinH = Math.sin(s.h), cosH = Math.cos(s.h);
  return { vf: vx * sinH + vz * cosH, vl: -vx * cosH + vz * sinH };
}

/** Current speed in km/h (display unit for the HUD chip). */
export function speedKmh(s: DriveState): number {
  return Math.hypot(s.vf, s.vl) * 3.6;
}

// ---------------------------------------------------------------------------
// Traffic lights — verbatim port of midnight-grid index.html:356-384 constants.
// ---------------------------------------------------------------------------

export const TL = { G: 11, Y: 2, AR: 1 } as const;
export const TLC = 2 * (TL.G + TL.Y + TL.AR); // 28 s full cycle

/** 0 green, 1 yellow, 2 red for axis 0; 3/4/5 mirror it for axis 1. */
export function sigPhase(simTime: number, i: number, j: number): number {
  const t = (simTime + (i * 5 + j * 7)) % TLC;
  return t < TL.G ? 0 : t < TL.G + TL.Y ? 1 : t < TLC / 2 ? 2 : t < TLC / 2 + TL.G ? 3 : t < TLC / 2 + TL.G + TL.Y ? 4 : 5;
}

/** axis 0 = east-west approaches, axis 1 = north-south approaches -> 0 green, 1 yellow, 2 red */
export function lightState(simTime: number, i: number, j: number, axis: 0 | 1): 0 | 1 | 2 {
  const p = sigPhase(simTime, i, j);
  return axis === 0 ? (p === 0 ? 0 : p === 1 ? 1 : 2) : p === 3 ? 0 : p === 4 ? 1 : 2;
}
