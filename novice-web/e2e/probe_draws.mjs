// probe_draws.mjs — dev probe: draw calls per route/viewport (not part of the suite)
import { chromium } from "@playwright/test";
const ADA = "aaaaaaa1-0000-4000-8000-000000000001";
const routes = process.argv.slice(2).length ? process.argv.slice(2) : ["/house", "/zone/bryant-park"];
const b = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
for (const vp of [{ w: 1440, h: 900, t: "desktop" }, { w: 1024, h: 768, t: "ipad" }]) {
  for (const r of routes) {
    const page = await b.newPage({ viewport: { width: vp.w, height: vp.h } });
    const errs = [];
    page.on("console", (m) => { if (m.type() === "error") errs.push(m.text()); });
    await page.goto(`http://localhost:3000${r}?childId=${ADA}&name=Ada`, { waitUntil: "networkidle" });
    await page.waitForTimeout(5000);
    const dc = await page.evaluate(() => window.__noviceDrawCalls ?? null);
    console.log(`PROBE ${vp.t} ${r} ${JSON.stringify(dc)} errors=${errs.length}${errs.length ? " " + errs.slice(0, 3).join(" | ") : ""}`);
    if (process.env.SHOT) await page.screenshot({ path: `/workspace/probe_${vp.t}_${r.replace(/\W+/g, "_")}.png` });
    await page.close();
  }
}
await b.close();
