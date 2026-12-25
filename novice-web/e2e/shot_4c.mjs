// shot_4c.mjs — Phase 4C 2D-mode captures (dev probe; e2e specs are the gate).
// usage: cd novice-web && node e2e/shot_4c.mjs [outdir]
import { chromium } from "@playwright/test";
import { Chess } from "chess.js";
const OUT = process.argv[2] ?? "/workspace/shots4c";
const ADA = "aaaaaaa1-0000-4000-8000-000000000001";
const API = "http://localhost:8000", WEB = "http://localhost:3000";
const SECRET = { "x-internal-secret": "phase2-e2e-secret" };
import fs from "node:fs"; fs.mkdirSync(OUT, { recursive: true });
const errors = [];
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
const page = await ctx.newPage();
page.on("console", (m) => { if (m.type() === "error") errors.push(`${page.url()}: ${m.text()}`); });
page.on("pageerror", (e) => errors.push(`${page.url()}: ${e.message}`));
const ev = (fn, arg) => page.evaluate(fn, arg);

// puzzles
await page.goto(`${WEB}/puzzles?childId=${ADA}`);
await page.waitForFunction(() => window.__novicePuzzleState?.().fen);
await page.click('[data-testid="sq-' + (await ev(() => { const s = window.__novicePuzzleState(); return s.solution[0].slice(0,2); })) + '"]');
await page.waitForTimeout(300);
await page.screenshot({ path: `${OUT}/puzzles.png` });

// hub
await page.goto(`${WEB}/missions?childId=${ADA}&name=Ada`);
await page.waitForSelector('[data-testid="hub-ready"][data-loaded="api"]');
await page.screenshot({ path: `${OUT}/hub.png` });

// vault mid-run: crack 2 locks, trip 1 alarm
await page.click('[data-testid="mission-vault"]');
await page.waitForFunction(() => window.__noviceMissionState?.().runId && window.__noviceMissionState().fen);
const runId = await ev(() => window.__noviceMissionState().runId);
const content = (await (await fetch(`${API}/internal/missions/run/${runId}`, { headers: SECRET })).json()).content;
const mv = async (u) => { await ev((u) => window.__noviceMissionMove(u.slice(0,2), u.slice(2,4)), u); await page.waitForTimeout(700); };
await mv(content[0].solution_uci[0]); await mv(content[1].solution_uci[0]);
{ const fen = await ev(() => window.__noviceMissionState().fen);
  const w = new Chess(fen).moves({ verbose: true }).find((m) => m.from + m.to !== content[2].solution_uci[0]);
  await mv(w.from + w.to); }
await page.screenshot({ path: `${OUT}/vault_mid.png` });
for (let i = 2; i < 5; i++) await mv(content[i].solution_uci[0]);
await page.waitForTimeout(500);
await page.screenshot({ path: `${OUT}/vault_open.png` });

// trap: watch + result
await page.goto(`${WEB}/missions?childId=${ADA}&name=Ada`);
await page.click('[data-testid="mission-trap"]');
await page.waitForTimeout(3200);
await page.screenshot({ path: `${OUT}/trap_watch.png` });
await page.waitForFunction(() => { const s = window.__noviceTrapState?.(); return s && !s.watching && s.fen; }, undefined, { timeout: 30000 });
await page.screenshot({ path: `${OUT}/trap_punish.png` });
const traps = JSON.parse(fs.readFileSync("../db/seed/traps_verified.json", "utf8"));
const tfen = await ev(() => window.__noviceTrapState().fen);
const tr = traps.find((t) => t.punish_fen === tfen);
await ev((u) => window.__noviceTrapMove(u.slice(0,2), u.slice(2,4)), tr.punish_uci);
await page.waitForFunction(() => window.__noviceTrapState().result);
await page.waitForTimeout(400);
await page.screenshot({ path: `${OUT}/trap_reversed.png` });

// trainer
await fetch(`${API}/api/mastery/mint`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ child_id: ADA }) });
await page.goto(`${WEB}/trainer?childId=${ADA}`);
await page.waitForFunction(() => window.__noviceTrainerState?.().cardId);
await page.waitForTimeout(400);
await page.screenshot({ path: `${OUT}/trainer_before.png` });
await ev(() => window.__noviceTrainerMove("d5", "c7"));
await page.waitForFunction(() => window.__noviceTrainerState().coach);
await page.waitForTimeout(400);
await page.screenshot({ path: `${OUT}/trainer_after.png` });
const ipad = await browser.newContext({ viewport: { width: 1024, height: 768 }, hasTouch: true });
const p2 = await ipad.newPage();
await p2.goto(`${WEB}/missions?childId=${ADA}&name=Ada`);
await p2.waitForSelector('[data-testid="hub-ready"][data-loaded="api"]');
await p2.screenshot({ path: `${OUT}/hub_ipad.png` });
console.log("SHOTS_DONE errors=" + errors.length); errors.forEach((e) => console.log("ERR", e));
await browser.close();
