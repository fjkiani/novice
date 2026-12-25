import { spawn } from "child_process";
import { Client } from "colyseus.js";
import { Pool } from "pg";

async function main() {
  const pool = new Pool({ connectionString: "postgresql://postgres@/novice_slice?host=/workspace/pgtmp&port=5433" });
  const g = (await pool.query(`INSERT INTO guardians (email, password_hash, display_name) VALUES ($1,'x','pg') RETURNING guardian_id::text`, [`pg-${Date.now()}@t.test`])).rows[0].guardian_id;
  const child = (await pool.query(`INSERT INTO child_profiles (guardian_id, display_name) VALUES ($1::uuid,'pg-kid') RETURNING child_id::text`, [g])).rows[0].child_id;
  const hostChild = (await pool.query(`INSERT INTO child_profiles (guardian_id, display_name) VALUES ($1::uuid,'pg-host') RETURNING child_id::text`, [g])).rows[0].child_id;

  const server = spawn("npx", ["tsx", "src/index.ts"], { env: { ...process.env, PORT: "2568" }, stdio: ["ignore","pipe","pipe"] });
  server.stderr!.on("data", d=>process.stdout.write("[srv]"+d));
  server.stdout!.on("data", d=>process.stdout.write("[srv]"+d));
  await new Promise(r => setTimeout(r, 4000));

  const c = new Client("ws://localhost:2568");
  const room = await c.joinOrCreate("shared_lobby", {
    houseId: "probe", approverChildIds: [hostChild], mode: "shared", childId: child, displayName: "probe-kid",
  });
  await new Promise(r => setTimeout(r, 1500));
  const players = (room.state as any).players;
  console.log("ctor:", players?.constructor?.name);
  console.log("proto chain:", Object.getOwnPropertyNames(Object.getPrototypeOf(players)));
  console.log("$items:", players?.$items instanceof Map, [...(players?.$items?.keys?.() ?? [])]);
  console.log("toJSON:", JSON.stringify(players?.toJSON?.()));
  console.log("typeof keys:", typeof players?.keys);
  console.log("Array.from(keys()):", Array.from(players?.keys?.() ?? []));
  console.log("ownKeys(Object.keys):", Object.keys(players ?? {}));
  console.log("has $items:", players?.$items !== undefined);
  console.log("size:", players?.size);
  process.exit(0);
}
main().catch(e => { console.error(e); process.exit(1); });
