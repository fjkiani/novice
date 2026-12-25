import { spawn } from "child_process";
import { Client } from "colyseus.js";
import { Pool } from "pg";

async function main() {
  const pool = new Pool({ connectionString: "postgresql://postgres@/novice_slice?host=/workspace/pgtmp&port=5433" });
  const g = (await pool.query(`INSERT INTO guardians (email, password_hash, display_name) VALUES ($1,'x','pw') RETURNING guardian_id::text`, [`pw-${Date.now()}@t.test`])).rows[0].guardian_id;
  const host = (await pool.query(`INSERT INTO child_profiles (guardian_id, display_name) VALUES ($1::uuid,'pw-host') RETURNING child_id::text`, [g])).rows[0].child_id;
  const walker = (await pool.query(`INSERT INTO child_profiles (guardian_id, display_name) VALUES ($1::uuid,'pw-walker') RETURNING child_id::text`, [g])).rows[0].child_id;
  await pool.query(`INSERT INTO parent_whitelist_approvals (approving_guardian_id, approving_child_id, whitelisted_child_id, scope, status, decided_at) VALUES ($1::uuid,$2::uuid,$3::uuid,'direct_friend','approved',now())`, [g, host, walker]);

  const server = spawn("npx", ["tsx", "src/index.ts"], { env: { ...process.env, PORT: "0" }, stdio: ["ignore","pipe","pipe"], detached: true });
  let port = 0;
  server.stdout!.on("data", (d) => { const m = String(d).match(/localhost:(\d+)/); if (m) port = Number(m[1]); });
  const deadline = Date.now() + 15000;
  while (port === 0 && Date.now() < deadline) await new Promise(r => setTimeout(r, 200));
  console.log("port:", port);

  const mk = async (childId: string, name: string) => {
    const c = new Client(`ws://localhost:${port}`);
    return c.joinOrCreate("private_house", { houseId: "pw", approverChildIds: [host], mode: "private", childId, displayName: name });
  };
  const roomA = await mk(host, "pw-host");
  const roomB = await mk(walker, "pw-walker");
  await new Promise(r => setTimeout(r, 800));
  roomB.send("avatar_move", { x: 7.5, z: -3.25, heading: 1.2 });
  await new Promise(r => setTimeout(r, 1000));
  console.log("walker SELF:", JSON.stringify((roomB.state as any).players.toJSON()));
  console.log("observer A:", JSON.stringify((roomA.state as any).players.toJSON()));
  process.exit(0);
}
main().catch(e => { console.error("FATAL", e); process.exit(1); });
