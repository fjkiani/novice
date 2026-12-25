import { chromium } from "@playwright/test";
const b = await chromium.launch();
const page = await b.newPage({ viewport: { width: 1207, height: 768 } });
await page.goto("http://localhost:3000/house?childId=aaaaaaa1-0000-4000-8000-000000000001&name=Ada", { waitUntil: "networkidle" });
await page.waitForTimeout(4000);
// walk toward the portal stairs at (-16.2, 15.5): a (x-) + s (z+) from spawn (0,12)
for (let i = 0; i < 14; i++) { await page.keyboard.down("a"); await page.keyboard.down("s"); await page.waitForTimeout(250); await page.keyboard.up("a"); await page.keyboard.up("s"); await page.waitForTimeout(120); }
await page.waitForTimeout(800); // proximity pad polls every 200ms
await page.screenshot({ path: "screenshots/18_subway_portal.png" });
console.log("portal shot taken, url still", page.url());
await b.close();
