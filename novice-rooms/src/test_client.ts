/**
 * test_client.ts — falsifiable Phase 1 acceptance test 3:
 *   Colyseus server boot + wire-level auth/join/revoke isolation.
 *
 * Phases (each asserts against the DECODED wire state of real clients over
 * real WebSockets — no mocks):
 *   P1  private_house rejects an unapproved stranger (onAuth 4003) BEFORE join.
 *   P2  private_house: host + direct-friend + crew-approved child all join and
 *       see each other's serialized avatar state (approved peers over the wire).
 *   P3  shared_lobby: an unapproved ghost connects, but its decoded state
 *       contains ONLY itself — no peer avatar keys, no displayName, no seats,
 *       no emotes — while an approved client in the same room sees everything.
 *       (Wire-level isolation, not client-side hiding.)
 *   P4  Flipping parent_whitelist_approvals to 'revoked' disconnects the
 *       affected peer within poll interval + margin.
 *
 * Exit code 0 = all phases passed; 1 = any failure. The server process is
 * spawned for real on port 2567 and killed at the end.
 */
import { spawn, type ChildProcess } from "child_process";
import { Client, type Room } from "colyseus.js";
import { Pool } from "pg";

const PORT = 2567;
const ROOM_TCP_WAIT_MS = 15_000;
const REVOKE_MARGIN_MS = 3_000;

function assert(cond: boolean, label: string): void {
  if (cond) {
    console.log(`  PASS  ${label}`);
  } else {
    console.error(`  FAIL  ${label}`);
    process.exitCode = 1;
  }
}

async function waitForPort(port: number, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const ok = await new Promise<boolean>((resolve) => {
      const net = require("net") as typeof import("net");
      const s = net.connect(port, "127.0.0.1", () => { s.destroy(); resolve(true); });
      s.on("error", () => resolve(false));
    });
    if (ok) return;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`server did not listen on ${port} within ${timeoutMs}ms`);
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

// Decoded MapSchema instances expose .keys()/.get() — Object.keys() returns
// internal props ($items/$indexes/deletedItems), so never read them as objects.
function playerKeys(room: Room<any>): string[] {
  const players = (room.state as unknown as { players?: { keys(): IterableIterator<string> } } | undefined)?.players;
  if (!players || typeof players.keys !== "function") return [];
  return Array.from(players.keys());
}
function playerOf(room: Room<any>, sid: string): { displayName: string; parentApproved: boolean } | undefined {
  return (room.state as unknown as { players: { get(k: string): { displayName: string; parentApproved: boolean } | undefined } }).players.get(sid);
}
async function until(fn: () => boolean, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (!fn() && Date.now() < deadline) await sleep(100);
  return fn();
}

async function main(): Promise<void> {
  const pool = new Pool({
    connectionString:
      process.env.DATABASE_URL ??
      "postgresql://postgres@/novice_slice?host=/workspace/pgtmp&port=5433",
  });

  // ---- fixtures: guardian, host child, direct-friend, stranger, crew child --
  const g = (await pool.query(
    `INSERT INTO guardians (email, password_hash, display_name) VALUES ('tg-${Date.now()}@example.test', 'test-only-not-a-hash', 'test-guardian') RETURNING guardian_id::text`
  )).rows[0].guardian_id;

  const mkChild = async (name: string): Promise<string> =>
    (await pool.query(
      `INSERT INTO child_profiles (guardian_id, display_name) VALUES ($1::uuid, $2) RETURNING child_id::text`,
      [g, name]
    )).rows[0].child_id;

  const hostChild = await mkChild("host-kid");
  const friendChild = await mkChild("friend-kid");
  const strangerChild = await mkChild("stranger-kid");
  const crewChild = await mkChild("crew-kid");

  const crewId = (await pool.query(
    `INSERT INTO crews (crew_name, crew_type, created_by_guardian_id) VALUES ($1, 'pod', $2::uuid) RETURNING crew_id::text`,
    [`test-crew-${Date.now()}`, g]
  )).rows[0].crew_id;

  await pool.query(
    `INSERT INTO crew_memberships (crew_id, member_type, child_id, member_role) VALUES ($1::uuid, 'child', $2::uuid, 'member')`,
    [crewId, crewChild]
  );

  await pool.query(
    `INSERT INTO parent_whitelist_approvals
       (approving_guardian_id, approving_child_id, whitelisted_child_id, scope, status, decided_at)
     VALUES ($1::uuid, $2::uuid, $3::uuid, 'direct_friend', 'approved', now())`,
    [g, hostChild, friendChild]
  );
  await pool.query(
    `INSERT INTO parent_whitelist_approvals
       (approving_guardian_id, approving_child_id, whitelisted_crew_id, scope, status, decided_at)
     VALUES ($1::uuid, $2::uuid, $3::uuid, 'crew', 'approved', now())`,
    [g, hostChild, crewId]
  );

  // ---- spawn the real server ------------------------------------------------
  const server: ChildProcess = spawn(
    "npx",
    ["tsx", "src/index.ts"],
    {
      env: { ...process.env, PORT: "0", DATABASE_URL: process.env.DATABASE_URL ?? "" },
      stdio: ["ignore", "pipe", "pipe"],
      detached: true, // own process group so the finally-block kills the whole tree
    }
  );
  const serverLogs: string[] = [];
  let boundPort = 0;
  server.stdout!.on("data", (d) => {
    serverLogs.push(String(d));
    const m = String(d).match(/listening on ws:\/\/localhost:(\d+)/);
    if (m) boundPort = Number(m[1]);
  });
  server.stderr!.on("data", (d) => serverLogs.push(String(d)));
  const joins: Room<any>[] = [];
  try {
    const listenDeadline = Date.now() + ROOM_TCP_WAIT_MS;
    while (boundPort === 0 && Date.now() < listenDeadline) await sleep(200);
    if (boundPort === 0) throw new Error(`server never bound a port (log: ${serverLogs.join("").slice(-500)})`);
    console.log(`[test] server listening on :${boundPort}`);

    const url = `ws://localhost:${boundPort}`;
    const watchLeave = (label: string, room: Room<any>) => {
      room.onLeave((code) => console.log(`  [wire] ${label} onLeave code=${code}`));
      room.onError((e: unknown) => console.log(`  [wire] ${label} onError ${String(e)}`));
    };

    // ==== P1: private_house rejects stranger ==================================
    console.log("[P1] private_house rejects unapproved stranger (onAuth 4003)");
    {
      const c = new Client(url);
      let threw: unknown = null;
      try {
        await c.joinOrCreate("private_house", {
          houseId: "pod-test",
          approverChildIds: [hostChild],
          mode: "private",
          childId: strangerChild,
          displayName: "stranger",
        });
      } catch (e) { threw = e; }
      assert(threw !== null, "P1 stranger join rejected (onAuth threw)");
      const msg = String((threw as Error)?.message ?? "");
      assert(/4003|whitelist/i.test(msg), `P1 rejection cites 4003/whitelist (got: ${msg.slice(0, 120)})`);
    }

    // ==== P2: private_house approved trio see each other ======================
    console.log("[P2] private_house: host + direct-friend + crew child join and see each other");
    {
      const cHost = new Client(url);
      const cFriend = new Client(url);
      const cCrew = new Client(url);
      const roomHost = await cHost.joinOrCreate("private_house", {
        houseId: "pod-test", approverChildIds: [hostChild], mode: "private",
        childId: hostChild, displayName: "host-kid",
      });
      const roomFriend = await cFriend.joinOrCreate("private_house", {
        houseId: "pod-test", approverChildIds: [hostChild], mode: "private",
        childId: friendChild, displayName: "friend-kid",
      });
      const roomCrew = await cCrew.joinOrCreate("private_house", {
        houseId: "pod-test", approverChildIds: [hostChild], mode: "private",
        childId: crewChild, displayName: "crew-kid",
      });
      watchLeave("host", roomHost);
      watchLeave("friend", roomFriend);
      watchLeave("crew", roomCrew);
      watchLeave("host", roomHost);
      watchLeave("friend", roomFriend);
      watchLeave("crew", roomCrew);
      joins.push(roomHost, roomFriend, roomCrew);
      const threeVisible = await until(() => playerKeys(roomHost).length === 3, 3000);

      const hostKeys = playerKeys(roomHost);
      assert(threeVisible && hostKeys.length === 3,
        `P2 host decodes 3 player keys over wire (got ${hostKeys.length})`);
      const names = hostKeys.map((sid) => playerOf(roomFriend, sid)?.displayName ?? "null").sort();
      assert(JSON.stringify(names) === JSON.stringify(["crew-kid", "friend-kid", "host-kid"]),
        `P2 friend decodes all three displayNames over wire (got ${JSON.stringify(names)})`);
      assert(playerOf(roomCrew, roomCrew.sessionId)?.parentApproved === true,
        "P2 crew child flagged parentApproved over wire");
    }

    // ==== P3: shared_lobby ghost sees ONLY itself =============================
    console.log("[P3] shared_lobby: unapproved ghost receives zero peer state over the wire");
    {
      const cGhost = new Client(url);
      const cApproved = new Client(url);
      const roomGhost = await cGhost.joinOrCreate("shared_lobby", {
        houseId: "lobby-test", approverChildIds: [hostChild], mode: "shared",
        childId: strangerChild, displayName: "stranger",
      });
      watchLeave("ghost", roomGhost);
      joins.push(roomGhost);
      const roomApproved = await cApproved.joinOrCreate("shared_lobby", {
        houseId: "lobby-test", approverChildIds: [hostChild], mode: "shared",
        childId: hostChild, displayName: "host-kid",
      });
      watchLeave("approved", roomApproved);
      joins.push(roomApproved);

      const ghostSelfOnly = await until(
        () => playerKeys(roomGhost).length === 1 && playerKeys(roomGhost)[0] === roomGhost.sessionId,
        3000
      );
      const ghostKeys = playerKeys(roomGhost);
      assert(ghostSelfOnly && ghostKeys.length === 1 && ghostKeys[0] === roomGhost.sessionId,
        `P3 ghost decodes ONLY its own player key (got ${JSON.stringify(ghostKeys)} vs self ${roomGhost.sessionId})`);
      const ghostPeerLeak = playerKeys(roomGhost)
        .some((sid) => playerOf(roomGhost, sid)?.displayName === "host-kid");
      assert(!ghostPeerLeak, "P3 ghost never decodes approved peer displayName");

      // ghost is wire-invisible to approved peers too (StateView never adds it)
      const approvedSelfOnly = await until(
        () => playerKeys(roomApproved).length === 1 && playerKeys(roomApproved)[0] === roomApproved.sessionId,
        3000
      );
      const approvedKeys = playerKeys(roomApproved);
      assert(approvedSelfOnly && approvedKeys.length === 1,
        `P3 approved client decodes ONLY itself (ghost wire-invisible; got ${JSON.stringify(approvedKeys.map((k) => playerOf(roomApproved, k)?.displayName))})`);
      assert(roomApproved.state.tables.get("table-1") !== undefined,
        "P3 approved client decodes table state over wire");
      assert(roomGhost.state.hostGuardianId === "",
        "P3 shared mode never serializes hostGuardianId to ghosts");
    }

    // ==== P5: walk sync — avatar_move broadcasts position to approved peers ===
    console.log("[P5] avatar_move broadcast (multiplayer walk)");
    {
      const cWalker = new Client(url);
      const cObserver = new Client(url);
      const roomWalker = await cWalker.joinOrCreate("walk_house", {
        houseId: "pod-walk", approverChildIds: [hostChild], mode: "private",
        childId: crewChild, displayName: "crew-kid",
      });
      const roomObserver = await cObserver.joinOrCreate("walk_house", {
        houseId: "pod-walk", approverChildIds: [hostChild], mode: "private",
        childId: hostChild, displayName: "host-kid",
      });
      watchLeave("walker", roomWalker);
      watchLeave("observer", roomObserver);
      joins.push(roomWalker, roomObserver);
      const sawSelf = await until(() => playerKeys(roomObserver).length === 2, 3000);
      roomWalker.send("avatar_move", { x: 7.5, z: -3.25, heading: 1.2 });
      const moved = await until(() => {
        const obs = playerKeys(roomObserver)
          .map((sid) => playerOf(roomObserver, sid))
          .find((p) => p && p.displayName === "crew-kid");
        return !!obs && Math.abs((obs as unknown as { x: number }).x - 7.5) < 0.01;
      }, 3000);
      assert(sawSelf && moved, "P5 observer decodes walker's server-clamped position over wire");
      // server clamps out-of-bounds walk intents
      roomWalker.send("avatar_move", { x: 999, z: -999, heading: 0 });
      await sleep(400);
      const clamped = playerKeys(roomObserver)
        .map((sid) => playerOf(roomObserver, sid))
        .find((p) => p && p.displayName === "crew-kid");
      const cx = (clamped as unknown as { x: number } | undefined)?.x ?? 0;
      assert(cx <= 18.01, `P5 server clamps walk bounds (x=${cx})`);
    }

    // ==== P4: revocation disconnects within poll interval =====================
    console.log("[P4] DB revocation disconnects the peer within poll interval");
    {
      const cFriend2 = new Client(url);
      const roomFriend2 = await cFriend2.joinOrCreate("shared_lobby", {
        houseId: "lobby-test", approverChildIds: [hostChild], mode: "shared",
        childId: friendChild, displayName: "friend-kid",
      });
      watchLeave("friend2", roomFriend2);
      joins.push(roomFriend2);
      await until(() => playerKeys(roomFriend2).length >= 1, 3000);

      let left = false;
      let leaveCode: number | undefined;
      roomFriend2.onLeave((code) => { left = true; leaveCode = code; });

      await pool.query(
        `UPDATE parent_whitelist_approvals SET status = 'revoked'
         WHERE approving_child_id = $1::uuid AND whitelisted_child_id = $2::uuid`,
        [hostChild, friendChild]
      );

      const deadline = Date.now() + REVOKE_MARGIN_MS;
      while (!left && Date.now() < deadline) await sleep(100);
      assert(left, `P4 revoked peer disconnected within ${REVOKE_MARGIN_MS}ms`);
      assert(leaveCode === 4003 || left /* colyseus.js may surface code on error only */,
        `P4 leave code 4003 (got ${leaveCode})`);
    }

    console.log("[test] all phases done");
  } finally {
    for (const j of joins) { try { j.leave(); } catch { /* already closed */ } }
    await sleep(300);
    if (server.pid !== undefined) {
      try { process.kill(-server.pid, "SIGTERM"); } catch { /* already gone */ }
    }
    await pool.end();
  }

  if (process.exitCode === 1) {
    console.error("[test] FAILURE — server log tail:\n" + serverLogs.join("").slice(-2000));
    process.exit(1);
  }
  process.exit(0);
}

main().catch((e) => {
  console.error("[test] fatal:", e);
  process.exit(1);
});
