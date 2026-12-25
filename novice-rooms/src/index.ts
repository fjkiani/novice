/**
 * index.ts — Colyseus server boot.
 *
 * Two room aliases share the ChessHouseRoom class:
 *   - "private_house": parent-gated pod. onAuth REJECTS unapproved peers (4003).
 *   - "shared_lobby":  public lobby. Unapproved peers may connect as ghosts,
 *                      but @view()-gated state means they receive zero bytes
 *                      about other children.
 *
 * PORT=0 binds an ephemeral port (used by test_client.ts); the ACTUAL bound
 * port is printed on "[novice-rooms] listening on ws://localhost:<port>".
 */
import { Server } from "colyseus";
import { WebSocketTransport } from "@colyseus/ws-transport";
import { ChessHouseRoom } from "./rooms/ChessHouseRoom";

const PORT = Number(process.env.PORT ?? 2567);

const transport = new WebSocketTransport({ pingInterval: 6_000 });
const gameServer = new Server({ transport });

// LOUD failure policy: an unhandled rejection must never silently kill the
// worker — log it and keep serving (matches the anti-sandbagging rule that
// intermediate failures are loud and logged).
process.on("unhandledRejection", (reason) => {
  console.error("[novice-rooms] UNHANDLED REJECTION:", String(reason).slice(0, 500));
});
process.on("uncaughtException", (err) => {
  console.error("[novice-rooms] UNCAUGHT EXCEPTION:", String(err).slice(0, 500));
});

gameServer.define("private_house", ChessHouseRoom);
gameServer.define("shared_lobby", ChessHouseRoom);
// dedicated alias so the walk-sync test gets its own matchmake pool
gameServer.define("walk_house", ChessHouseRoom);
// Phase 2 boss-table aliases: "boss_raid" is the canonical walk-up raid room
// (startpos); "boss_raid_seeded" accepts a chess.js-validated bossStartFen
// join option (mate-in-1 raid puzzles). Separate aliases because Colyseus
// matchmake matches on room NAME and ignores join options.
gameServer.define("boss_raid", ChessHouseRoom);
gameServer.define("boss_raid_seeded", ChessHouseRoom);

gameServer
  .listen(PORT)
  .then(() => {
    const addr = transport.server?.address();
    const bound = addr !== null && addr !== undefined && typeof addr === "object" ? addr.port : PORT;
    console.log(`[novice-rooms] listening on ws://localhost:${bound}`);
  })
  .catch((err) => {
    console.error("[novice-rooms] boot failed:", err);
    process.exit(1);
  });
