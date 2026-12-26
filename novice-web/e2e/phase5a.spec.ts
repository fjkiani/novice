/**
 * phase5a.spec.ts — Phase 5A open-world corridor proof (clean-slate stack
 * booted by run.sh): /city streams the real Manhattan corridor (2,439 real
 * footprints, 56 chunks) with Vehicles + Transit + city-missions mounted,
 * under the <180 draw-call gate at desktop AND iPad viewports; then plays the
 * real systems end-to-end — cab hop-in/drive/hop-out, school banner claim,
 * Dashboard Trap Turbo -> express subway ride, and (fresh page) the 12-second
 * Turnstile Chess Tactic -> local N-train ride. Plus the /missions top-nav
 * geometry gate (reported clipping defect) and the zero-error contract.
 *
 * All coordinates below are corridor ENU meters (origin Bryant Park,
 * x = east, z = south+; re-projected by scripts/nyc_build/reproject_5a.py)
 * and trace to shipped data files: vehicleProps.json (cab_0), 
 * city_missions_data.json (M041, trap pad), transitData.ts (STAIRS_PLACED).
 */
import { test, expect, type Page } from "@playwright/test";
import { walkTo } from "./walk";

const ADA = "aaaaaaa1-0000-4000-8000-000000000001";
const SHOTS = "screenshots";

// real anchors (corridor ENU frame — provenance in the header comment)
const CAB_0 = { x: -1468.2, z: 2375.0 };            // vehicleProps.json cab_0 (5 Av curb, re-projected centerline placement — see provenance.phase5a_rework)
const M041 = { x: -1763.87, z: 2015.54 };           // city_missions_data.json (P.S. 041)
const TRAP_PAD = { x: -1919.35, z: 2361.13 };       // dashboard_trap anchor (W 4 St)
const W4_STAIR_SOUTH = { x: -1891.14, z: 2276.78 }; // STAIRS_PLACED[0] (i9wp-a4ja)
const W4_STAIR_NORTH = { x: -1993.66, z: 2497.42 }; // STAIRS_PLACED[1] (i9wp-a4ja)

const consoleErrors: string[] = [];
const pageErrors: string[] = [];
const webglErrors: string[] = [];

function watch(page: Page): void {
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(`${page.url()}: ${msg.text()}`);
    if (/webgl|webglcontext/i.test(msg.text())) {
      if (/loseContext: context already lost/i.test(msg.text())) return; // benign (see phase4b)
      webglErrors.push(msg.text());
    }
  });
  page.on("pageerror", (err) => pageErrors.push(`${page.url()}: ${err.message}`));
}

async function drawCalls(page: Page, route = "/city"): Promise<number> {
  const dc = await page.evaluate((r) => (window as unknown as { __noviceDrawCalls?: Record<string, { calls: number }> }).__noviceDrawCalls?.[r] ?? null, route);
  expect(dc, `draw-call probe must be wired on ${route}`).toBeTruthy();
  return dc!.calls;
}

type CityState = { ready: boolean; player: { x: number; z: number }; spawn: { x: number; z: number };
  chunks: { loaded: number; visible: number; desired: number };
  stats: { buildings: number; triangles: number; chunkCount: number } | null } | null;
async function cityState(page: Page): Promise<CityState> {
  return page.evaluate(() => (window as unknown as { __noviceCityState?: CityState }).__noviceCityState ?? null);
}
type VehicleState = { mode: string; speedKmh: number; vehicleId: string | null; pos: { x: number; z: number }; prompt: string | null } | null;
async function vehicleState(page: Page): Promise<VehicleState> {
  return page.evaluate(() => (window as unknown as { __noviceVehicleState?: VehicleState }).__noviceVehicleState ?? null);
}
type TransitState = { mode: string; station: string; express: boolean; timerLeft: number | null;
  prompt: string | null; announcement: string | null; tacticSolutionUci: string | null; ridePos: { x: number; z: number } | null } | null;
async function transitState(page: Page): Promise<TransitState> {
  return page.evaluate(() => (window as unknown as { __noviceTransitState?: TransitState }).__noviceTransitState ?? null);
}
type MissionSnapshot = { claimedSchools: string[]; expressUnlocked: boolean; lastPayoutCoins: number | null; syncError: string | null } | null;
async function missionState(page: Page): Promise<MissionSnapshot> {
  return page.evaluate(() => (window as unknown as { __noviceCityMissionState?: () => MissionSnapshot }).__noviceCityMissionState?.() ?? null);
}

/** pickDaily replica (missionData.ts): items[day % len], day = floor(now/86400000) */
function pickDailyIdx(page: Page, len: number): Promise<number> {
  return page.evaluate((n) => Math.floor(Date.now() / 86_400_000) % n, len);
}

/** Click a TacticalBoard move through its square testids. */
async function boardMove(page: Page, prefix: string, uci: string): Promise<void> {
  await page.click(`[data-testid="${prefix}${uci.slice(0, 2)}"]`, { timeout: 10_000 });
  await page.click(`[data-testid="${prefix}${uci.slice(2, 4)}"]`, { timeout: 10_000 });
}

test.describe.configure({ mode: "serial" });

test("28: /city — real corridor streams, chunks load, draw calls < 180 (desktop + iPad)", async ({ page }) => {
  watch(page);
  test.setTimeout(120_000);
  await page.goto(`/city?childId=${ADA}&name=Ada`);
  await page.waitForFunction(() => {
    const s = (window as unknown as { __noviceCityState?: CityState }).__noviceCityState;
    return s?.ready === true && s.chunks.loaded >= 9;
  }, undefined, { timeout: 60_000 });
  const st = (await cityState(page))!;
  // real audit data, not invented: 2,439 footprints / 56 chunks / 68,124 tris
  expect(st.stats?.buildings).toBe(2439);
  expect(st.stats?.chunkCount).toBe(56);
  expect(st.stats?.triangles).toBe(68124);
  // spawn = Washington Square Park centroid (manifest)
  expect(Math.hypot(st.player.x - st.spawn.x, st.player.z - st.spawn.z)).toBeLessThan(3);
  const dcDesktop = await drawCalls(page);
  expect(dcDesktop).toBeLessThan(180);
  await page.setViewportSize({ width: 1024, height: 768 }); // iPad-class viewport (phase2 pattern)
  await page.waitForTimeout(1500);
  const dcIpad = await drawCalls(page);
  expect(dcIpad, `iPad draw calls ${dcIpad}`).toBeLessThan(180);
  // attribution panel (NYC Open Data credits) toggles
  await page.getByTestId("city-credits").click();
  await expect(page.getByTestId("city-credits-panel")).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/5a_28_city_street.png` });
});

test("29: vehicles — hop in the cab, drive, hop out", async ({ page }) => {
  watch(page);
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.goto(`/city?childId=${ADA}&name=Ada`);
  await page.waitForFunction(() => (window as unknown as { __noviceCityState?: CityState }).__noviceCityState?.ready === true);
  // walk to cab_0 (real 5 Av curb placement, ~210 m from the WSP spawn)
  const before = await walkTo(page, CAB_0.x, CAB_0.z, 2.0, 240_000);
  // hop-in prompt + button appear (Sketchbook enter state machine)
  await expect(page.getByTestId("vehicle-prompt")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId("vehicle-hop-btn")).toBeVisible();
  await page.keyboard.press("f");
  await page.waitForFunction(() => (window as unknown as { __noviceVehicleState?: VehicleState }).__noviceVehicleState?.mode === "drive", undefined, { timeout: 15_000 });
  // drive: hold W (throttle) — real kinematic model + building-AABB collision.
  // Sample speed AND displacement while driving (the cab keeps accelerating past
  // 8 km/h, so displacement must be measured mid-drive, not after releasing W).
  await page.keyboard.down("w");
  let fast = 0;
  let disp = 0;
  for (let i = 0; i < 60; i++) {
    await page.waitForTimeout(150);
    const v = (await vehicleState(page))!;
    fast = Math.max(fast, v.speedKmh);
    disp = Math.max(disp, Math.hypot(v.pos.x - before.x, v.pos.z - before.z));
    if (fast > 8 && disp > 8) break;
  }
  await page.keyboard.up("w");
  expect(fast, "cab must reach real driving speed").toBeGreaterThan(8);
  expect(disp, "cab must actually travel").toBeGreaterThan(5);
  await expect(page.getByTestId("vehicle-speed-chip")).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/5a_29_driving.png` });
  // hop out — Sketchbook exit: dropped beside the driver door
  await page.keyboard.press("f");
  await page.waitForFunction(() => (window as unknown as { __noviceVehicleState?: VehicleState }).__noviceVehicleState?.mode === "walk", undefined, { timeout: 15_000 });
});

test("30: school banner claim — real M041 campus, real mate-in-1, server payout", async ({ page }) => {
  watch(page);
  test.setTimeout(360_000);
  await page.goto(`/city?childId=${ADA}&name=Ada`);
  await page.waitForFunction(() => (window as unknown as { __noviceCityState?: CityState }).__noviceCityState?.ready === true);
  // walk from the WSP spawn to P.S. 041 Greenwich Village (~570 m)
  await walkTo(page, M041.x, M041.z, 2.4, 260_000);
  await page.keyboard.press("e");
  await expect(page.getByTestId("city-mission-overlay")).toBeVisible({ timeout: 10_000 });
  // solve the daily mate-in-1 (same pickDaily as the client)
  const data = await page.evaluate(async () => {
    const d = await (await fetch("/geodata/city_missions/city_missions_data.json")).json();
    return { puzzles: d.school_banner.puzzles as { puzzle_id: string; solution_uci: string[] }[] };
  });
  const idx = await pickDailyIdx(page, data.puzzles.length);
  const uci = data.puzzles[idx]!.solution_uci[0]!; // mate in 1: one kid move
  await boardMove(page, "city-mission-square-", uci);
  await expect(page.getByTestId("city-mission-overlay")).not.toBeVisible({ timeout: 10_000 });
  // banner claimed + exactly one 25-coin payout, persisted through the BFF
  await page.waitForFunction(() => {
    const s = (window as unknown as { __noviceCityMissionState?: () => MissionSnapshot }).__noviceCityMissionState?.();
    // claim is optimistic client-side; the 25-coin payout lands when the
    // server POST resolves — wait for either the payout or an honest syncError
    return s?.claimedSchools.includes("M041") === true && (s?.lastPayoutCoins !== null || s?.syncError !== null);
  }, undefined, { timeout: 20_000 });
  const ms = (await missionState(page))!;
  expect(ms.lastPayoutCoins).toBe(25);
  expect(ms.syncError).toBeNull();
  const hub = await page.request.get(`/api/city/missions?child_id=${ADA}`);
  expect(hub.ok()).toBeTruthy();
  const hubBody = await hub.json();
  expect(hubBody.claimed_schools.map((c: { school_id: string }) => c.school_id)).toContain("M041");
  await page.screenshot({ path: `${SHOTS}/5a_30_school_claim.png` });
});

test("31+32: Dashboard Trap Turbo unlocks the express — ride the N train to Canal St", async ({ page }) => {
  watch(page);
  // one mount for both phases: the Trap Turbo express pass is per-mount sticky
  // state in TransitSystem (a fresh page reload returns to the normal turnstile)
  test.setTimeout(420_000);
  await page.goto(`/city?childId=${ADA}&name=Ada`);
  await page.waitForFunction(() => (window as unknown as { __noviceCityState?: CityState }).__noviceCityState?.ready === true);
  // walk to the trap pad at W 4 St (~390 m from the WSP spawn)
  await walkTo(page, TRAP_PAD.x, TRAP_PAD.z, 2.4, 200_000);
  await page.keyboard.press("e");
  await expect(page.getByTestId("city-mission-overlay")).toBeVisible({ timeout: 10_000 });
  const data = await page.evaluate(async () => {
    const d = await (await fetch("/geodata/city_missions/city_missions_data.json")).json();
    return { traps: d.dashboard_trap.traps as { trap_id: string; punish_uci: string }[] };
  });
  const idx = await pickDailyIdx(page, data.traps.length);
  await boardMove(page, "city-mission-square-", data.traps[idx]!.punish_uci);
  await expect(page.getByTestId("city-mission-overlay")).not.toBeVisible({ timeout: 10_000 });
  await page.waitForFunction(() => {
    const s = (window as unknown as { __noviceCityMissionState?: () => MissionSnapshot }).__noviceCityMissionState?.();
    // express unlocks synchronously; the 40-coin payout lands when the server
    // POST resolves — wait for either the payout or an honest syncError
    return s?.expressUnlocked === true && (s?.lastPayoutCoins !== null || s?.syncError !== null);
  }, undefined, { timeout: 20_000 });
  const ms = (await missionState(page))!;
  expect(ms.lastPayoutCoins).toBe(40);
  expect(ms.syncError).toBeNull();
  const hub = (await (await page.request.get(`/api/city/missions?child_id=${ADA}`)).json());
  expect(hub.missions.dashboard_trap_turbo.status).toBe("completed");
  await page.screenshot({ path: `${SHOTS}/5a_31_trap_turbo.png` });

  // ---- express ride (same mount: the pass is still latched) ----
  // walk to the W 4 St stair south of the trap pad (~95 m); its nearest N
  // platform is 8 St-NYU (real geometry after re-projection)
  await walkTo(page, W4_STAIR_SOUTH.x, W4_STAIR_SOUTH.z, 2.0, 120_000);
  await page.keyboard.press("e");
  // stairs transition (1.8 s), then the express pass bypasses the turnstile
  await page.waitForFunction(() => (window as unknown as { __noviceTransitState?: TransitState }).__noviceTransitState?.mode === "stairs", undefined, { timeout: 10_000 });
  await page.waitForFunction(() => (window as unknown as { __noviceTransitState?: TransitState }).__noviceTransitState?.mode === "train", undefined, { timeout: 20_000 });
  const t = (await transitState(page))!;
  // the "Trap Turbo pass" bypass announcement is transient: once the express
  // pulls in it is replaced by the nonstop-to-Canal arrival text — both say
  // "EXPRESS unlocked", so assert on the durable part + the express flag
  expect(t.announcement).toContain("EXPRESS unlocked");
  expect(t.express).toBe(true);
  // board when the doors open (compressed schedule brings the train in ~6 s)
  await page.waitForFunction(() => {
    const s = (window as unknown as { __noviceTransitState?: TransitState }).__noviceTransitState;
    return (s?.prompt ?? "").includes("board");
  }, undefined, { timeout: 30_000 });
  await page.keyboard.press("e");
  // express ride: ridePos tracks the real N..S20R polyline southbound
  await page.waitForFunction(() => {
    const s = (window as unknown as { __noviceTransitState?: TransitState }).__noviceTransitState;
    return s?.ridePos !== null && s?.ridePos !== undefined;
  }, undefined, { timeout: 20_000 });
  const r0 = (await transitState(page))!.ridePos!;
  await page.screenshot({ path: `${SHOTS}/5a_32_express_ride.png` });
  // nonstop to Canal St, then hop off (the express never auto-alights)
  await page.waitForFunction(() => {
    const s = (window as unknown as { __noviceTransitState?: TransitState }).__noviceTransitState;
    return (s?.prompt ?? "").includes("hop off");
  }, undefined, { timeout: 150_000 });
  await page.keyboard.press("e");
  await page.waitForFunction(() => (window as unknown as { __noviceTransitState?: TransitState }).__noviceTransitState?.mode === "street", undefined, { timeout: 30_000 });
  const tEnd = (await transitState(page))!;
  expect(tEnd.announcement).toContain("Canal");
  const w = await page.evaluate(() => (window as unknown as { __noviceWalkerPos?: { x: number; z: number } }).__noviceWalkerPos);
  expect(Math.hypot(w!.x - r0.x, w!.z - r0.z)).toBeGreaterThan(500); // really rode south
});

test("33: fresh page — solve the 12-second Turnstile Chess Tactic, ride the express", async ({ page }) => {
  watch(page);
  test.setTimeout(600_000);
  await page.goto(`/city?childId=${ADA}&name=Ada`); // fresh mount: turnstile is NOT bypassed
  await page.waitForFunction(() => (window as unknown as { __noviceCityState?: CityState }).__noviceCityState?.ready === true);
  // walk to the W 4 St stair nearest the spawn (~417 m); nearest N platform
  // from this entrance is Prince St (real geography, post re-projection)
  await walkTo(page, W4_STAIR_NORTH.x, W4_STAIR_NORTH.z, 2.0, 240_000);
  await page.keyboard.press("e");
  await page.waitForFunction(() => (window as unknown as { __noviceTransitState?: TransitState }).__noviceTransitState?.mode === "turnstile", undefined, { timeout: 20_000 });
  // solve the 12-second tactic through the real board squares
  await expect(page.getByTestId("turnstile-overlay")).toBeVisible();
  // Playwright-level clicks are too slow here: after the long walk the corridor
  // render saturates the main thread, every click round-trip costs seconds and
  // the 12 s timer cycles traps underneath the test. Drive the REAL board click
  // handler through the repo's sanctioned square seam instead (a real MouseEvent
  // on the real square element — the ChessTableScene e2e pattern), then poll
  // IN-PAGE via waitForFunction (zero round-trips per poll).
  for (let round = 0; round < 5; round++) {
    const t = (await transitState(page))!;
    if (t.mode !== "turnstile") break; // solved on an earlier round: overlay already gone
    expect(t.tacticSolutionUci).toBeTruthy();
    await page.evaluate((uci) => {
      const w = window as unknown as { __noviceSquareClick?: (sq: string) => void };
      // two clicks in ONE tick hit a stale React closure (the second click sees
      // selected===null and re-selects instead of moving) — space them so the
      // selection state commits between clicks
      w.__noviceSquareClick?.(uci.slice(0, 2));
      setTimeout(() => w.__noviceSquareClick?.(uci.slice(2, 4)), 150);
    }, t.tacticSolutionUci!);
    // solved -> the game leaves turnstile mode (overlay unmounts); if the move
    // was wrong the 12 s timer eventually cycles the next real trap — wait for
    // either, in-page, then re-read the (possibly new) tactic
    await page.waitForFunction(() => {
      const s = (window as unknown as { __noviceTransitState?: TransitState }).__noviceTransitState;
      return s?.mode !== "turnstile";
    }, undefined, { timeout: 15_000 }).catch(() => {}); // wrong move: 15 s covers a full 12 s timer cycle
    const st = (await transitState(page))!;
    if (st.mode !== "turnstile") break;
    await page.waitForTimeout(800); // wrong/late: let the next trap cycle in
  }
  await expect(page.getByTestId("turnstile-overlay")).not.toBeVisible({ timeout: 10_000 });
  const tBoarded = (await transitState(page))!;
  expect(tBoarded.express).toBe(true); // solving the tactic earns the express too
  // board + ride the express to Canal St, hop off at the end of the line.
  // From Prince St the compressed schedule brings the N in ~50 s — the 4 s
  // dwell window opens only then, so budget generously.
  await page.waitForFunction(() => {
    const s = (window as unknown as { __noviceTransitState?: TransitState }).__noviceTransitState;
    return (s?.prompt ?? "").includes("board");
  }, undefined, { timeout: 120_000 });
  await page.keyboard.press("e");
  await page.screenshot({ path: `${SHOTS}/5a_33_train_ride.png` });
  await page.waitForFunction(() => {
    const s = (window as unknown as { __noviceTransitState?: TransitState }).__noviceTransitState;
    return (s?.prompt ?? "").includes("hop off");
  }, undefined, { timeout: 150_000 });
  await page.keyboard.press("e");
  await page.waitForFunction(() => (window as unknown as { __noviceTransitState?: TransitState }).__noviceTransitState?.mode === "street", undefined, { timeout: 30_000 });
});

test("34: fresh page — skip the tactic, ride the LOCAL with real dwell hops; buses run on real shapes", async ({ page }) => {
  watch(page);
  test.setTimeout(540_000);
  await page.goto(`/city?childId=${ADA}&name=Ada`);
  await page.waitForFunction(() => (window as unknown as { __noviceCityState?: CityState }).__noviceCityState?.ready === true);
  await walkTo(page, W4_STAIR_NORTH.x, W4_STAIR_NORTH.z, 2.0, 240_000);
  await page.keyboard.press("e");
  await page.waitForFunction(() => (window as unknown as { __noviceTransitState?: TransitState }).__noviceTransitState?.mode === "turnstile", undefined, { timeout: 20_000 });
  await expect(page.getByTestId("turnstile-overlay")).toBeVisible();
  await page.getByTestId("turnstile-skip").click(); // Skip — ride the local instead
  await expect(page.getByTestId("turnstile-overlay")).not.toBeVisible({ timeout: 10_000 });
  const tLocal = (await transitState(page))!;
  expect(tLocal.express).toBe(false); // no punishment: local, timer gone
  await page.waitForFunction(() => {
    const s = (window as unknown as { __noviceTransitState?: TransitState }).__noviceTransitState;
    return (s?.prompt ?? "").includes("board");
  }, undefined, { timeout: 120_000 });
  await page.keyboard.press("e");
  // local: dwells at every real station — hop off at the first "hop off" prompt
  await page.waitForFunction(() => {
    const s = (window as unknown as { __noviceTransitState?: TransitState }).__noviceTransitState;
    return (s?.prompt ?? "").includes("hop off");
  }, undefined, { timeout: 150_000 });
  await page.keyboard.press("e");
  await page.waitForFunction(() => (window as unknown as { __noviceTransitState?: TransitState }).__noviceTransitState?.mode === "street", undefined, { timeout: 30_000 });
  // buses: the M5 + M104 run their real saved shapes/schedules (2 Hz seam)
  const v0 = await page.evaluate(() => (window as unknown as { __noviceTransitVehicle?: Record<string, { x: number; z: number }> }).__noviceTransitVehicle);
  await page.waitForTimeout(12_000);
  const v1 = await page.evaluate(() => (window as unknown as { __noviceTransitVehicle?: Record<string, { x: number; z: number }> }).__noviceTransitVehicle);
  for (const bus of ["M5", "M104"]) {
    expect(v0?.[bus], `${bus} seam present`).toBeTruthy();
    const moved = Math.hypot(v1![bus]!.x - v0![bus]!.x, v1![bus]!.z - v0![bus]!.z);
    expect(moved, `${bus} must move on its real polyline`).toBeGreaterThan(5);
  }
});

test("35: /missions top-nav geometry gate + zero console/page/WebGL errors", async ({ page }) => {
  watch(page);
  test.setTimeout(120_000);
  for (const [w, h] of [[1440, 900], [1024, 768]] as const) {
    await page.setViewportSize({ width: w, height: h });
    await page.goto(`/missions?childId=${ADA}&name=Ada`);
    await page.waitForSelector('[data-testid="hub-cards"]', { timeout: 20_000 });
    const geo = await page.evaluate(() => {
      const bar = document.querySelector('[data-testid="arcade-topbar"]')!;
      const rb = bar.getBoundingClientRect();
      const kids = [...bar.children].map((c) => c.getBoundingClientRect());
      return { top: rb.top, bottom: rb.bottom,
               kidsInside: kids.every((k) => k.top >= rb.top - 0.5 && k.bottom <= rb.bottom + 0.5),
               overflowX: document.documentElement.scrollWidth - window.innerWidth };
    });
    expect(geo.top).toBeGreaterThanOrEqual(0);          // never clipped off the top edge
    expect(geo.kidsInside).toBeTruthy();                // back/badge/coins fully inside the bar
    expect(geo.overflowX).toBeLessThanOrEqual(0);
  }
  await page.screenshot({ path: `${SHOTS}/5a_34_missions_nav.png` });
  expect(consoleErrors, "console errors").toEqual([]);
  expect(pageErrors, "page errors").toEqual([]);
  expect(webglErrors, "webgl errors").toEqual([]);
});
