/**
 * phase4c.spec.ts — Phase 4C arcade + living-park proof (clean-slate stack
 * booted by run.sh): Heist Hub on real API data, tracker navigation, shared
 * KidHud in BOTH parks, Trap Master 900 boss table wired to the worker,
 * Vault kiosk + Ride buttons, arcade pixel checks. Same zero-error contract.
 */
import { test, expect, type Page } from "@playwright/test";
import { walkTo } from "./walk";

const ADA = "aaaaaaa1-0000-4000-8000-000000000001";
const SHOTS = "screenshots";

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

async function drawCalls(page: Page, route: string): Promise<number> {
  const dc = await page.evaluate((r) => (window as unknown as { __noviceDrawCalls?: Record<string, { calls: number }> }).__noviceDrawCalls?.[r] ?? null, route);
  expect(dc, `draw-call probe must be wired on ${route}`).toBeTruthy();
  return dc!.calls;
}

test.describe.configure({ mode: "serial" });

test("21: Heist Hub — 4 rarity cards from the real hub API", async ({ page }) => {
  watch(page);
  await page.goto(`/missions?childId=${ADA}&name=Ada`);
  await expect(page.getByTestId("hub-ready")).toHaveAttribute("data-loaded", "api");
  for (const [key, bounty] of [["story_raid", 50], ["vault_heist", 50], ["catch_the_trap", 40], ["comeback_dojo", 25]] as const) {
    const card = page.getByTestId(`hub-card-${key}`);
    await expect(card).toBeVisible();
    expect(await card.getAttribute("data-status")).toBeTruthy();
    await expect(page.getByTestId(`hub-bounty-${key}`)).toHaveText(`+${bounty}`);
  }
  // the earlier suites really played these modes on this clean slate, so the
  // hub must reflect those rows (no invented progress)
  await expect(page.getByTestId("hub-card-vault_heist")).not.toHaveAttribute("data-status", "new");
  await expect(page.getByTestId("hub-card-catch_the_trap")).not.toHaveAttribute("data-status", "new");
  await expect(page.getByTestId("hub-card-comeback_dojo")).not.toHaveAttribute("data-status", "empty");
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  await page.screenshot({ path: `${SHOTS}/4c_21_hub.png` });
});

test("22: /house KidHud + living park + tracker → hub (draw calls < 180)", async ({ page }) => {
  watch(page);
  await page.goto(`/house?childId=${ADA}&name=Ada`);
  await page.waitForSelector("canvas");
  await page.waitForFunction(() => /\d/.test(document.querySelector('[data-testid="coin-counter"]')?.textContent ?? ""));
  for (const id of ["virtual-joystick", "emote-wheel-toggle", "heat-stars", "voice-chip", "locker-button", "tracker-chip"]) {
    await expect(page.getByTestId(id)).toBeVisible();
  }
  // tracker count comes from the hub API (a number once loaded)
  await expect(page.getByTestId("tracker-chip")).toHaveAttribute("data-ready", /^\d+$/);
  await page.waitForTimeout(2500);
  const calls = await drawCalls(page, "/house");
  expect(calls, `/house draw calls ${calls} (beams + kiosk + walkers) must stay under 180`).toBeLessThan(180);
  await page.screenshot({ path: `${SHOTS}/4c_22_wsp_living.png` });
  await page.getByTestId("tracker-chip").click();
  await page.waitForURL(/\/missions\?/, { timeout: 15000 });
  await expect(page.getByTestId("hub-ready")).toHaveAttribute("data-loaded", "api");
});

test("23: Vault kiosk opens Vault Heist; Ride Uptown button rides the subway", async ({ page }) => {
  watch(page);
  await page.goto(`/house?childId=${ADA}&name=Ada`);
  await page.waitForSelector("canvas");
  await page.waitForTimeout(2500);
  await walkTo(page, 6.2, 8.6, 2.0);
  await expect(page.getByTestId("kiosk-interact")).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/4c_23_kiosk.png` });
  await page.keyboard.press("e");
  await page.waitForURL(/\/missions\?.*mode=vault/, { timeout: 15000 });
  await expect(page.getByTestId("vault-hud")).toBeVisible({ timeout: 20000 });
  await expect(page.getByTestId("vault-clock")).toHaveText(/^\s*\d\d:\d\d$/);
  await page.getByTestId("vault-quit").click();

  await page.goto(`/house?childId=${ADA}&name=Ada`);
  await page.waitForSelector("canvas");
  await page.waitForTimeout(2500);
  await walkTo(page, -16.2, 15.5, 2.3);
  await expect(page.getByTestId("ride-button")).toBeVisible();
  await expect(page.getByTestId("ride-button")).toHaveText(/Ride Uptown/);
  await page.getByTestId("ride-button").click();
  await page.waitForURL(/zone\/bryant-park/, { timeout: 15000 });
});

test("24: Bryant Park — shared KidHud, joystick walks, Trap Master 900 boss table", async ({ page }) => {
  watch(page);
  await page.goto(`/zone/bryant-park?childId=${ADA}&name=Ada`);
  await page.waitForSelector("canvas");
  await page.waitForFunction(() => /\d/.test(document.querySelector('[data-testid="coin-counter"]')?.textContent ?? ""));
  for (const id of ["virtual-joystick", "emote-wheel-toggle", "voice-chip", "locker-button", "tracker-chip"]) {
    await expect(page.getByTestId(id)).toBeVisible();
  }
  // stars are room-scoped; Bryant has no room → pill hidden, never a fake 0
  await expect(page.getByTestId("heat-stars")).toHaveCount(0);
  await page.waitForTimeout(3000);
  const calls = await drawCalls(page, "/zone/bryant-park");
  expect(calls, `Bryant draw calls ${calls} must stay under 180`).toBeLessThan(180);
  await page.screenshot({ path: `${SHOTS}/4c_24_bryant.png` });

  // joystick: drag the knob up (screen up = walk north = z decreases)
  const before = await page.evaluate(() => (window as unknown as { __noviceWalkerPos: { z: number } }).__noviceWalkerPos.z);
  const box = (await page.getByTestId("virtual-joystick").boundingBox())!;
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx, cy - 40, { steps: 4 });
  await page.waitForTimeout(700);
  await page.mouse.up();
  const after = await page.evaluate(() => (window as unknown as { __noviceWalkerPos: { z: number } }).__noviceWalkerPos.z);
  expect(after, "joystick must move the Bryant walker north").toBeLessThan(before - 0.8);

  // walk to the Trap Master; the prompt advertises the elo the table requests
  await walkTo(page, -4.5, -3, 2.8);
  const prompt = page.getByTestId("tap-interact");
  await expect(prompt).toBeVisible();
  await expect(prompt).toContainText("Trap Master");
  await expect(prompt).toContainText("900 ELO");
  await prompt.click();
  await page.waitForURL(/\/table\/boss-trap-master/, { timeout: 15000 });
  await page.waitForSelector("canvas");
  await expect(page.getByText(/The Trap Master smirks/)).toBeVisible({ timeout: 20000 });
  // play 1. e4 through the real click seam → the 900 boss table must answer
  await page.waitForFunction(() => !!(window as unknown as { __noviceState?: () => { fen: string | null } }).__noviceState?.().fen, undefined, { timeout: 20000 });
  await page.evaluate(() => {
    const w = window as unknown as { __noviceSquareClick: (s: string) => void };
    w.__noviceSquareClick("e2");
  });
  await page.waitForTimeout(250);
  await page.evaluate(() => (window as unknown as { __noviceSquareClick: (s: string) => void }).__noviceSquareClick("e4"));
  await page.waitForFunction(() => {
    const f = (window as unknown as { __noviceState?: () => { fen: string | null } }).__noviceState?.().fen ?? "";
    return / w .* 2$/.test(f); // boss replied: white to move, move 2
  }, undefined, { timeout: 30000 });
  await page.screenshot({ path: `${SHOTS}/4c_24_trap_master_table.png` });
});

test("25: Ride Downtown button returns to Washington Square", async ({ page }) => {
  watch(page);
  await page.goto(`/zone/bryant-park?childId=${ADA}&name=Ada`);
  await page.waitForSelector("canvas");
  await page.waitForTimeout(2500);
  await walkTo(page, 8.8, 7, 2.2);
  await expect(page.getByTestId("ride-button")).toHaveText(/Ride Downtown/);
  await page.getByTestId("ride-button").click();
  await page.waitForURL(/\/house/, { timeout: 15000 });
});

test("26: arcade pixel checks — trap copy unclipped, vault console, no debug strings", async ({ page }) => {
  watch(page);
  await page.goto(`/missions?childId=${ADA}&name=Ada&mode=trap`);
  await expect(page.getByTestId("trap-status")).toBeVisible({ timeout: 20000 });
  await expect(page.getByTestId("trap-portrait")).toBeVisible();
  await page.waitForFunction(() => {
    const s = (window as unknown as { __noviceTrapState?: () => { watching: boolean } }).__noviceTrapState?.();
    return !!s && !s.watching;
  }, undefined, { timeout: 30000 });
  const clip = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="trap-status"]') as HTMLElement;
    return { sw: el.scrollWidth, cw: el.clientWidth, sh: el.scrollHeight, ch: el.clientHeight };
  });
  expect(clip.sw, "trap copy must not overflow horizontally").toBeLessThanOrEqual(clip.cw + 1);
  expect(clip.sh, "trap copy must not overflow vertically").toBeLessThanOrEqual(clip.ch + 1);
  const body = await page.textContent("body");
  expect(body).not.toMatch(/engine_note|Stockfish|cp\b|selector:|auto-played/i);
  await page.getByTestId("trap-quit").click();

  await page.goto(`/missions?childId=${ADA}&name=Ada&mode=vault`);
  await expect(page.getByTestId("vault-hud")).toBeVisible({ timeout: 20000 });
  await expect(page.getByTestId("vault-locks").locator('[data-testid^="vault-lock-"]')).toHaveCount(5);
  await expect(page.getByTestId("vault-strikes").locator('[data-testid^="vault-pip-"]')).toHaveCount(3);
  await expect(page.getByTestId("vault-clock")).toHaveText(/^\s*\d\d:\d\d$/);
  const t1 = await page.getByTestId("vault-clock").textContent();
  await page.waitForTimeout(2200);
  const t2 = await page.getByTestId("vault-clock").textContent();
  expect(t2, "vault clock must tick down").not.toBe(t1);
  await page.getByTestId("vault-quit").click();

  await page.goto(`/puzzles?childId=${ADA}&name=Ada`);
  await expect(page.getByTestId("puzzle-meta")).toBeVisible({ timeout: 20000 });
  expect(await page.textContent("body")).not.toMatch(/auto-played|setup /i);
});

test("27: Phase 4C ZERO console errors, page errors, WebGL errors", async () => {
  expect(pageErrors, `page errors:\n${pageErrors.join("\n")}`).toEqual([]);
  expect(webglErrors, `webgl errors:\n${webglErrors.join("\n")}`).toEqual([]);
  expect(consoleErrors, `unexpected console errors:\n${consoleErrors.join("\n")}`).toEqual([]);
});
