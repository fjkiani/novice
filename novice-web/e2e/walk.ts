/**
 * walk.ts — e2e helper: steer the local walker to (tx, tz) with WASD taps,
 * reading the scene's published window.__noviceWalkerPos (w = z-, s = z+,
 * a = x-, d = x+). Axis-wise taps sized to the remaining distance.
 */
import type { Page } from "@playwright/test";

type Pos = { x: number; z: number };

export async function walkerPos(page: Page): Promise<Pos | null> {
  return page.evaluate(() => (window as unknown as { __noviceWalkerPos?: Pos }).__noviceWalkerPos ?? null);
}

export async function walkTo(page: Page, tx: number, tz: number, r = 2.2, timeoutMs = 40000): Promise<Pos> {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const w = await walkerPos(page);
    if (!w) { await page.waitForTimeout(200); continue; }
    const dx = tx - w.x, dz = tz - w.z;
    const d = Math.hypot(dx, dz);
    if (d < r) return w;
    const keys: string[] = [];
    if (Math.abs(dx) > 0.35) keys.push(dx > 0 ? "d" : "a");
    if (Math.abs(dz) > 0.35) keys.push(dz > 0 ? "s" : "w");
    // 4.2 m/s walk speed; aim for ~70% of the remaining distance per tap
    const ms = Math.min(900, Math.max(110, ((d - r * 0.5) / 4.2) * 1000 * 0.7));
    for (const k of keys) await page.keyboard.down(k);
    await page.waitForTimeout(ms);
    for (const k of keys) await page.keyboard.up(k);
    await page.waitForTimeout(60);
  }
  const w = await walkerPos(page);
  throw new Error(`walkTo(${tx}, ${tz}) timed out at ${JSON.stringify(w)}`);
}
