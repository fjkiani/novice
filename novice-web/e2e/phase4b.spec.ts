/**
 * phase4b.spec.ts — Phase 4B visual proof (clean-slate stack booted by run.sh):
 * mastery review loop, Vault Heist, Catch the Trap, subway portal transition,
 * Bryant Park zone draw calls < 180. Same zero-error contract as phase2.spec.ts.
 */
import { test, expect, type Page } from "@playwright/test";
import * as fs from "fs";
import * as path from "path";
import { walkTo } from "./walk";

const ADA = "aaaaaaa1-0000-4000-8000-000000000001";
const SHOTS = "screenshots";
const API = "http://localhost:8000";

const consoleErrors: string[] = [];
const pageErrors: string[] = [];
const webglErrors: string[] = [];

function watch(page: Page): void {
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(`${page.url()}: ${msg.text()}`);
    if (/webgl|webglcontext/i.test(msg.text())) {
      // BENIGN by construction: "loseContext: context already lost" is the
      // browser confirming the context IS lost — the exact state the portal
      // round-trip's dispose path wants (DisposalBridge guards its own call;
      // R3F's internal unmount cleanup makes the redundant one). Any REAL
      // WebGL failure (unexpected loss, shader/context errors) still fails
      // the gate.
      if (/loseContext: context already lost/i.test(msg.text())) return;
      webglErrors.push(msg.text());
    }
  });
  page.on("pageerror", (err) => pageErrors.push(`${page.url()}: ${err.message}`));
}

test.describe.configure({ mode: "serial" });

type TrainerState = {
  cardId: string | null; warningKind: string | null; selector: string | null;
  hopeCount: number | null; msg: string; review: { outcome: string; box: number;
  interval: string; mastered: boolean; coins_awarded: number } | null;
  mastered: boolean; coinsAwarded: number; fen: string | null;
};

test("16: mastery review loop — warning, SRS box, review outcome (real API)", async ({ page }) => {
  watch(page);
  // mint Ada's seeded blunder into a card through the REAL endpoint
  const mint = await page.request.post(`${API}/api/mastery/mint`, {
    data: { child_id: ADA, game_id: "44444444-4444-4444-8444-444444444444" } });
  expect(mint.status()).toBe(200);
  expect((await mint.json()).minted).toBeGreaterThanOrEqual(1);

  await page.goto(`/trainer?childId=${ADA}`);
  await page.waitForSelector('[data-testid="trainer-warning"]');
  // wait for the card to load (warning becomes the Threat copy)
  await page.waitForFunction(() => {
    const st = (window as unknown as { __noviceTrainerState?: () => TrainerState }).__noviceTrainerState?.();
    return !!st?.cardId;
  });
  const st = await page.evaluate(() => (window as unknown as { __noviceTrainerState: () => TrainerState }).__noviceTrainerState());
  expect(st.warningKind).toBe("Threat");             // missed_fork -> Threat
  expect(st.msg).toMatch(/opponent threatening/i);

  // Phase 4C: the served position is the REAL missed fork (seed.sql). Before
  // the review the board shows the opponent's threat (c6xd5) as a red arrow.
  expect(st.fen).toBe("r3kb1r/pp3ppp/2p5/3N4/8/8/PPP2PPP/R3K2R w KQkq - 0 1");
  await expect(page.locator('[data-testid="arrow-c6d5"]')).toBeVisible();
  await expect(page.locator('[data-testid="trainer-shields"]')).toHaveAttribute("data-streak", "0");
  await expect(page.locator('[data-testid="trainer-meta"]')).toHaveCount(0);   // debug strings gone
  await expect(page.locator("body")).not.toContainText(/selector:|box \d\/6|auto-played/);

  // play the engine-best fork Nc7+ (best_uci is now filled at mint, no hand-set column)
  await page.evaluate(() => (window as unknown as { __noviceTrainerMove: (f: string, t: string) => boolean }).__noviceTrainerMove("d5", "c7"));
  await page.waitForFunction(() => {
    const s = (window as unknown as { __noviceTrainerState?: () => TrainerState }).__noviceTrainerState?.();
    return !!s?.review;
  });
  const after = await page.evaluate(() => (window as unknown as { __noviceTrainerState: () => TrainerState }).__noviceTrainerState());
  expect(after.review!.outcome).toBe("clean");       // real path: engine best matched
  expect(after.review!.box).toBe(2);                  // box 1 -> 2
  expect(after.review!.interval).toBe("1d");
  expect(after.hopeCount).toBe(0);                    // ONE source: the review response
  await expect(page.locator('[data-testid="trainer-shields"]')).toHaveAttribute("data-streak", "1");
  await expect(page.locator('[data-testid="arrow-d5c7"]')).toBeVisible();   // gold best move
  await expect(page.locator('[data-testid="ring-e8"]')).toBeVisible();      // forked king
  await expect(page.locator('[data-testid="ring-a8"]')).toBeVisible();      // forked rook
  // coach tip via the REAL /api/coach/comment route (dry-run template, grounded)
  await expect(page.locator('[data-testid="trainer-coach"]')).toHaveAttribute("data-model", /dry_run_template/, { timeout: 10000 });
  // no bottom overflow: the page never scrolls and the panel is fully on-screen
  const fit = await page.evaluate(() => {
    const se = document.scrollingElement!;
    const els = ["trainer-board", "trainer-panel", "trainer-warning"].map((id) => document.querySelector(`[data-testid="${id}"]`)!.getBoundingClientRect().bottom);
    return { scroll: se.scrollHeight - window.innerHeight, maxBottom: Math.max(...els), vh: window.innerHeight };
  });
  expect(fit.scroll).toBeLessThanOrEqual(0);
  expect(fit.maxBottom).toBeLessThanOrEqual(fit.vh);
  await page.screenshot({ path: `${SHOTS}/14_trainer_review.png` });
});

test("17: Vault Heist — 5 puzzles, ticking clock, win pays coins (real API)", async ({ page }) => {
  watch(page);
  // The vault's puzzle selection query is deterministic (unsolved, nearest the
  // child level). Scout via the API, read the solutions from the GUARDED
  // internal diagnostics endpoint (internal secret — never client-facing),
  // then solve the UI's run move-by-move through the seam.
  const scout = await page.request.post(`${API}/api/missions/vault-heist/start`, { data: { child_id: ADA } });
  expect(scout.status()).toBe(200);
  const scoutRun = (await scout.json()) as { run_id: string };
  const scoutContent = await page.request.get(`${API}/internal/missions/run/${scoutRun.run_id}`, {
    headers: { "x-internal-secret": "phase2-e2e-secret" } });
  expect(scoutContent.status()).toBe(200);
  const content = (await scoutContent.json()).content as Array<{ solution_uci: string[] }>;

  await page.goto(`/missions?childId=${ADA}`);
  await page.click('[data-testid="mission-vault"]');
  await page.waitForSelector('[data-testid="vault-hud"]');
  await page.waitForFunction(() => {
    const s = (window as unknown as { __noviceMissionState?: () => { fen: string | null; runId: string | null } }).__noviceMissionState?.();
    return !!s?.fen && !!s.runId;
  });

  for (let puzzle = 0; puzzle < 5; puzzle++) {
    const kidMove = content[puzzle]!.solution_uci[0]!;   // kid's move: line ply 0
    await page.evaluate((u) => (window as unknown as { __noviceMissionMove: (f: string, t: string) => boolean }).__noviceMissionMove(u.slice(0, 2), u.slice(2, 4)), kidMove);
    await page.waitForFunction(({ p, u }) => {
      const s = (window as unknown as { __noviceMissionState?: () => { puzzleIndex: number; result: string; msg: string } }).__noviceMissionState?.();
      return !!s && (s.puzzleIndex > p || s.result === "won" || s.result === "lost");
    }, { p: puzzle, u: kidMove });
    const st = await page.evaluate(() => (window as unknown as { __noviceMissionState: () => { puzzleIndex: number; result: string } }).__noviceMissionState());
    if (st.result === "won") break;
    expect(st.puzzleIndex, `puzzle ${puzzle} did not advance`).toBe(puzzle + 1);
  }
  await page.waitForFunction(() => {
    const s = (window as unknown as { __noviceMissionState?: () => { result: string } }).__noviceMissionState?.();
    return s?.result === "won";
  });
  const won = await page.evaluate(() => (window as unknown as { __noviceMissionState: () => { coinsAwarded: number; result: string } }).__noviceMissionState());
  expect(won.result).toBe("won");
  expect(won.coinsAwarded).toBe(50);                  // zero strikes
  await page.screenshot({ path: `${SHOTS}/15_vault_heist_won.png` });
});

test("18: Catch the Trap — watch phase, then punish (engine-verified)", async ({ page }) => {
  watch(page);
  await page.goto(`/missions?childId=${ADA}`);
  await page.click('[data-testid="mission-trap"]');
  // watch phase auto-plays the lead-in + bait moves, then hands over
  await page.waitForFunction(() => {
    const s = (window as unknown as { __noviceTrapState?: () => { watching: boolean; fen: string | null; runId: string | null } }).__noviceTrapState?.();
    return !!s && !s.watching && !!s.fen && !!s.runId;
  }, undefined, { timeout: 30000 });
  const st = await page.evaluate(() => (window as unknown as { __noviceTrapState: () => { fen: string; runId: string; trapName: string | null } }).__noviceTrapState());

  // the punish move comes from the engine-verified seed (fen match)
  const trapsPath = path.join(__dirname, "..", "..", "db", "seed", "traps_verified.json");
  const traps = JSON.parse(fs.readFileSync(trapsPath, "utf8")) as Array<{ punish_fen: string; punish_uci: string }>;
  const trap = traps.find((t) => t.punish_fen === st.fen);
  expect(trap, "UI punish position must match a verified trap").toBeTruthy();
  const punishUci: string = trap!.punish_uci;

  await page.evaluate((u) => (window as unknown as { __noviceTrapMove: (f: string, t: string) => boolean }).__noviceTrapMove(u.slice(0, 2), u.slice(2, 4)), punishUci);
  await page.waitForFunction(() => {
    const s = (window as unknown as { __noviceTrapState?: () => { result: string | null } }).__noviceTrapState?.();
    return !!s?.result;
  });
  const res = await page.evaluate(() => (window as unknown as { __noviceTrapState: () => { result: string; coinsAwarded: number } }).__noviceTrapState());
  expect(res.result).toBe("won");
  expect(res.coinsAwarded).toBe(40);
  await page.screenshot({ path: `${SHOTS}/16_trap_punished.png` });
});

test("19: subway portal — walk up, press E, land in Bryant Park (<180 draw calls)", async ({ page }) => {
  watch(page);
  await page.goto(`/house?childId=${ADA}&name=Ada`);
  await page.waitForSelector("canvas");
  await page.waitForTimeout(3000);

  // walk to the NW-corner stairwell at (-16.2, 15.5): from spawn (0, 12) hold
  // A (west, x-) + S (south, z+) — w drives z NEGATIVE (north), s drives z positive
  await page.keyboard.down("a");
  await page.keyboard.down("s");
  await page.waitForFunction(() => {
    const w = (window as unknown as { __noviceWalkerPos?: { x: number; z: number } }).__noviceWalkerPos;
    return !!w && w.x < -13.6 && w.z > 14.4;
  }, undefined, { timeout: 25000 });
  await page.keyboard.up("a");
  await page.keyboard.up("s");
  // fine-step into the 2.6 m proximity pad
  for (let i = 0; i < 20; i++) {
    const near = await page.evaluate(() => {
      const w = (window as unknown as { __noviceWalkerPos?: { x: number; z: number } }).__noviceWalkerPos;
      return !!w && Math.hypot(w.x - -16.2, w.z - 15.5) < 2.4;
    });
    if (near) break;
    // fine-step: west if x is short, south if z is short
    const go = await page.evaluate(() => {
      const w = (window as unknown as { __noviceWalkerPos?: { x: number; z: number } }).__noviceWalkerPos;
      return w && w.x > -15.9 ? "a" : "s";
    });
    await page.keyboard.down(go);
    await page.waitForTimeout(220);
    await page.keyboard.up(go);
  }
  await page.keyboard.press("e");
  await page.waitForURL(/zone\/bryant-park/, { timeout: 15000 });
  await page.waitForSelector("canvas");
  await page.waitForTimeout(3500);
  const dc = await page.evaluate(() => (window as unknown as { __noviceDrawCalls?: Record<string, { calls: number }> }).__noviceDrawCalls?.["/zone/bryant-park"] ?? null);
  expect(dc, "draw-call probe must be wired in Bryant Park").toBeTruthy();
  expect(dc!.calls, `Bryant Park draw calls ${dc!.calls} must stay under 180`).toBeLessThan(180);
  await page.screenshot({ path: `${SHOTS}/17_bryant_park.png` });
  // and back through the downtown stairs (Phase 4C: moved off the camera
  // sightline to BRYANT_STAIRS_POS (9, 7); its pad centre is (8.8, 7))
  await walkTo(page, 8.8, 7, 2.2);
  // the proximity pad polls every 200ms — let it register "near" before E
  await page.waitForTimeout(600);
  await page.keyboard.press("e");
  await page.waitForURL(/\/house/, { timeout: 15000 });
});

test("20: Phase 4B ZERO console errors, page errors, WebGL errors", async () => {
  expect(pageErrors, `page errors:\n${pageErrors.join("\n")}`).toEqual([]);
  expect(webglErrors, `webgl errors:\n${webglErrors.join("\n")}`).toEqual([]);
  expect(consoleErrors, `unexpected console errors:\n${consoleErrors.join("\n")}`).toEqual([]);
});
