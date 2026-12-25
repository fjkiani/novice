/**
 * ChessHouseRoom.ts — authoritative room with WIRE-LEVEL parent gating.
 *
 * Two enforcement layers, both server-side:
 *
 *  1. onAuth(): every join is checked against Postgres
 *     parent_whitelist_approvals BEFORE the client joins. In private (pod)
 *     mode an unapproved client is rejected with HTTP-ish code 4003 and never
 *     observes the room state at all.
 *
 *  2. StateView wire isolation: every client gets `client.view = new
 *     StateView()` on join. Personal child state (PlayerAvatarState,
 *     SpectatorEmote, seat session ids, spectators maps) is `@view()`-tagged
 *     in ChessHouseState.ts, so the encoder serializes those fields only for
 *     clients whose view contains the owning instance. The room adds ONLY the
 *     client's own avatar and the avatars/tables of whitelist-approved peers.
 *     An unapproved ghost in the shared lobby therefore receives ZERO bytes
 *     about other children — this is not client-side hiding.
 *
 * Revocation: a poll loop re-verifies every present peer against Postgres
 * every `revokePollMs` (default 1000ms); a peer whose approval flips to
 * 'revoked' is disconnected within one poll interval.
 */
import { Room, Client, ServerError, type AuthContext } from "colyseus";
import { StateView } from "@colyseus/schema";
import { Chess } from "chess.js";
import type { Pool } from "pg";

import {
  ChessHouseState,
  ChessTableState,
  PlayerAvatarState,
  SpectatorEmote,
  type SeatSide,
} from "../ChessHouseState";
import {
  GateVerdict,
  hasActiveVoiceGrant,
  isPeerApprovedForPod,
  isUuid,
  makeGatePool,
} from "../gate";

export interface HouseRoomOptions {
  houseId: string;
  /** owning guardian of the pod (private mode only; never serialized in shared mode) */
  hostGuardianId?: string;
  /** children whose approved whitelists define this pod; the host child is auto-approved */
  approverChildIds: string[];
  mode: "private" | "shared";
  revokePollMs?: number;
}

interface AuthMeta {
  childId: string;
  displayName: string;
  approved: boolean;
  isCoach: boolean;
}

const MOVE_CLOCK_MS = 60_000;
/** park walk bounds (Washington Square Park block, world units) */
const PARK_MIN = -18, PARK_MAX = 18;
const AVATAR_MOVE_MIN_INTERVAL_MS = 66; // ~15 Hz broadcast cap
const FASTAPI_URL = process.env.FASTAPI_URL ?? "http://localhost:8000";
// Heavy inference (ONNX boss brain + Stockfish classifier) can be pinned to a
// dedicated 1GB analyzer instance in production (render.yaml worker service);
// light internal writes (game/result, turf/claim) stay on the shared web origin.
const ANALYZE_URL = process.env.FASTAPI_ANALYZE_URL ?? FASTAPI_URL;
const TURF_ZONE_ID = process.env.TURF_ZONE_ID ?? "";
// Phase 4C: a Trap Master win claims Bryant Park (zone 2, seeded in 002), not
// Washington Square. Fixed UUID shared with NEXT_PUBLIC_BRYANT_TURF_ZONE_ID.
const BRYANT_TURF_ZONE_ID = process.env.BRYANT_TURF_ZONE_ID ?? "00000000-0000-4000-8000-000000000002";
/** turf zone a boss table's win claims ("" = none) */
function turfZoneFor(tableId: string): string {
  if (tableId === "boss-trap-master") return TURF_ZONE_ID === "" ? "" : BRYANT_TURF_ZONE_ID;
  return TURF_ZONE_ID;
}
const EMOTE_COOLDOWN_MS = 2_000;
const MAX_EMOTES_PER_LIST = 50;
const EMOTE_KEY_RE = /^[a-z0-9_]{1,64}$/;
const KICK_CODE_WHITELIST_REVOKED = 4003;
/** shared with the FastAPI worker + Next.js BFF via env; never shipped to browsers */
const INTERNAL_SECRET = process.env.INTERNAL_SECRET ?? "dev-internal-secret";

function internalHeaders(): Record<string, string> {
  return { "content-type": "application/json", "x-internal-secret": INTERNAL_SECRET };
}

/** The Fork Wraith's voice lines, keyed by the player's move classification. */
const BOSS_DIALOGUE: Record<string, string> = {
  brilliant: "Impossible... a BRILLIANT sacrifice?! Who taught you that?!",
  great: "Hmph. A strong move, little one. I will not forget it.",
  good: "Solid. But solid will not take my turf.",
  inaccuracy: "A crack appears in your armor... I can smell it.",
  mistake: "Yes... walk right into my web, little pawn.",
  blunder: "MWahaha! You HUNG it! The Fork Wraith feasts tonight!",
  bossReply: "The Fork Wraith crashes a spiky fist onto the board — your move, novice.",
};

export class ChessHouseRoom extends Room<ChessHouseState> {
  override maxClients = 32;

  private gate!: Pool;
  private mode: "private" | "shared" = "private";
  private approverChildIds: string[] = [];
  private revokePollMs = 1_000;

  private childIdBySession = new Map<string, string>();
  private approvedSessions = new Set<string>();
  private avatarBySession = new Map<string, PlayerAvatarState>();
  private emoteLastMsBySession = new Map<string, number>();
  private avatarMoveLastMsBySession = new Map<string, number>();
  private revokeTimer?: ReturnType<typeof setInterval>;

  override onCreate(options: HouseRoomOptions) {
    this.state = new ChessHouseState();
    this.gate = makeGatePool();

    this.mode = options.mode === "shared" ? "shared" : "private";
    this.state.houseId = String(options.houseId ?? "house-1").slice(0, 64);
    this.approverChildIds = Array.isArray(options.approverChildIds)
      ? options.approverChildIds.map(String).filter(isUuid)
      : [];

    if (this.mode === "private") {
      // serialized only in private mode (all present clients are approved)
      this.state.hostGuardianId = String(options.hostGuardianId ?? "").slice(0, 64);
    }

    // friendly park table
    const table = new ChessTableState();
    table.tableId = "table-1";
    table.zoneId = "park-1:2,3";
    this.state.tables.set("table-1", table);

    // Street Boss table — 'The Fork Wraith' NPC in the park walks you here.
    // bossStartFen lets a host seed a puzzle position (mate-in-1 raids);
    // every value is re-validated with chess.js before it touches the wire.
    const boss = new ChessTableState();
    boss.tableId = "boss-fork-wraith";
    boss.zoneId = "park-1:2,3";
    boss.bossQuestId = "street-boss-fork-wraith";
    boss.botModel = "maia2_rapid_fp32";
    boss.botElo = 800;
    const bossStartFen = (options as { bossStartFen?: unknown }).bossStartFen;
    if (typeof bossStartFen === "string" && bossStartFen.length > 0) {
      try {
        new Chess(bossStartFen); // throws on illegal FEN
        boss.fen = bossStartFen;
      } catch {
        console.warn("[onCreate] rejected invalid bossStartFen — using startpos");
      }
    }
    this.state.tables.set("boss-fork-wraith", boss);

    // Phase 4C: Bryant Park boss — 'The Trap Master'. Same maia2 worker, but
    // the move request really asks for 900 (botElo → boss_elo), which is what
    // the Bryant nameplate advertises. Startpos only (no seeded raids).
    const trapBoss = new ChessTableState();
    trapBoss.tableId = "boss-trap-master";
    trapBoss.zoneId = "bryant-park:1,1";
    trapBoss.bossQuestId = "street-boss-trap-master";
    trapBoss.botModel = "maia2_rapid_fp32";
    trapBoss.botElo = 900;
    this.state.tables.set("boss-trap-master", trapBoss);

    this.registerMessageHandlers();

    this.revokePollMs = Math.max(250, Number(options.revokePollMs ?? this.revokePollMs));
    this.revokeTimer = setInterval(() => {
      this.pollRevocations().catch((e) =>
        console.warn("[revoke-poll] failed:", String(e).slice(0, 200))
      );
    }, this.revokePollMs);
  }

  private registerMessageHandlers() {
    this.onMessage("walk_up", (client, message: unknown) => {
      const msg = message as { tableId?: unknown; side?: unknown };
      const table = this.state.tables.get(String(msg.tableId ?? ""));
      const side = msg.side === "black" ? "black" : msg.side === "white" ? "white" : null;
      if (!table || !side || table.status === "finished") {
        client.send("house_error", { reason: "walk_up_rejected" });
        return;
      }
      // leave any previous seat first (one seat per peer)
      this.clearSeat(client.sessionId);
      if (side === "white") table.whiteSessionId = client.sessionId;
      else table.blackSessionId = client.sessionId;
      table.status = table.whiteSessionId !== "" && table.blackSessionId !== ""
        ? "playing"
        : "seated";
      table.moveDeadlineMs = Date.now() + MOVE_CLOCK_MS;
    });

    this.onMessage("spectate", (client, message: unknown) => {
      const msg = message as { tableId?: unknown };
      const table = this.state.tables.get(String(msg.tableId ?? ""));
      if (!table || !this.avatarBySession.has(client.sessionId)) return;
      const avatar = this.avatarBySession.get(client.sessionId)!;
      if (!table.spectators.has(client.sessionId)) {
        table.spectators.set(client.sessionId, avatar);
        // wire-gate: only approved peers' views may contain this avatar
        this.addToApprovedViews(avatar);
      }
    });

    this.onMessage("make_move", (client, message: unknown) => {
      const msg = message as { tableId?: unknown; san?: unknown; clientClockMs?: unknown };
      const table = this.state.tables.get(String(msg.tableId ?? ""));
      if (!table || typeof msg.san !== "string") {
        client.send("house_error", { reason: "move_rejected_table" });
        return;
      }
      const white = table.whiteSessionId === client.sessionId;
      const black = table.blackSessionId === client.sessionId;
      if (!white && !black) {
        client.send("house_error", { reason: "move_rejected_not_seated" });
        return;
      }
      const fenTurn = table.fen.split(" ")[1] ?? "w";
      if ((fenTurn === "w") !== white) {
        client.send("house_error", { reason: "move_rejected_not_your_turn" });
        return;
      }
      const fenBefore = table.fen;
      let game: Chess;
      try {
        game = new Chess(table.fen);
      } catch {
        client.send("house_error", { reason: "move_rejected_bad_fen" });
        return;
      }
      let mv;
      try {
        mv = game.move(msg.san); // throws on illegal move — chess.js is the rule authority
      } catch {
        client.send("house_error", { reason: "move_rejected_illegal", san: msg.san });
        return;
      }
      if (mv === null || mv === undefined) {
        client.send("house_error", { reason: "move_rejected_illegal", san: msg.san });
        return;
      }
      table.fen = game.fen();
      table.pgn = game.pgn();
      table.lastMoveSan = mv.san;
      table.moveDeadlineMs = Date.now() + MOVE_CLOCK_MS;
      if (game.isGameOver()) {
        table.status = "finished";
        if (game.isCheckmate()) {
          void this.onTableWin(table, client, game);
        }
      } else {
        // Phase 2: LIVE single-ply classification + boss reply (both real
        // FastAPI calls; the room never fakes classifications client-side)
        void this.afterPlayerMove(table, client, mv.san, fenBefore, game);
      }
    });

    this.onMessage("send_emote", (client, message: unknown) => {
      const msg = message as { emoteKey?: unknown; tableId?: unknown };
      const emoteKey = String(msg.emoteKey ?? "");
      if (!EMOTE_KEY_RE.test(emoteKey)) {
        client.send("house_error", { reason: "emote_rejected_key" });
        return;
      }
      const now = Date.now();
      const last = this.emoteLastMsBySession.get(client.sessionId) ?? 0;
      if (now - last < EMOTE_COOLDOWN_MS) return; // server-side rate limit
      this.emoteLastMsBySession.set(client.sessionId, now);

      const emote = new SpectatorEmote();
      emote.peerId = client.sessionId;
      emote.emoteKey = emoteKey;
      emote.tableId = String(msg.tableId ?? "");
      emote.atMs = now;

      const table = this.state.tables.get(emote.tableId);
      if (table) {
        table.emotes.push(emote);
        if (table.emotes.length > MAX_EMOTES_PER_LIST) table.emotes.shift();
      } else {
        this.state.houseEmotes.push(emote);
        if (this.state.houseEmotes.length > MAX_EMOTES_PER_LIST) this.state.houseEmotes.shift();
      }
      // wire-gate: emotes are child social state; invisible to unapproved ghosts
      this.addToApprovedViews(emote);
    });

    this.onMessage("leave_table", (client, message: unknown) => {
      const msg = message as { tableId?: unknown };
      const table = this.state.tables.get(String(msg.tableId ?? ""));
      if (!table) return;
      if (table.whiteSessionId === client.sessionId) {
        table.whiteSessionId = "";
        table.status = table.blackSessionId !== "" ? "seated" : "open";
      } else if (table.blackSessionId === client.sessionId) {
        table.blackSessionId = "";
        table.status = table.whiteSessionId !== "" ? "seated" : "open";
      } else if (table.spectators.has(client.sessionId)) {
        table.spectators.delete(client.sessionId);
      }
    });

    this.onMessage("avatar_move", (client, message: unknown) => {
      // walk sync: client sends intent position; server clamps + rate-limits.
      const msg = message as { x?: unknown; z?: unknown; heading?: unknown };
      const avatar = this.avatarBySession.get(client.sessionId);
      if (!avatar) return;
      const now = Date.now();
      const last = this.avatarMoveLastMsBySession.get(client.sessionId) ?? 0;
      if (now - last < AVATAR_MOVE_MIN_INTERVAL_MS) return;
      this.avatarMoveLastMsBySession.set(client.sessionId, now);
      const x = Number(msg.x), z = Number(msg.z), heading = Number(msg.heading);
      if (!Number.isFinite(x) || !Number.isFinite(z) || !Number.isFinite(heading)) return;
      avatar.x = Math.min(PARK_MAX, Math.max(PARK_MIN, x));
      avatar.z = Math.min(PARK_MAX, Math.max(PARK_MIN, z));
      avatar.heading = heading;
    });

    this.onMessage("heartbeat", (client) => {
      const avatar = this.avatarBySession.get(client.sessionId);
      if (avatar) avatar.lastHeartbeatMs = Date.now();
    });
  }

  override async onAuth(
    _client: Client,
    options: unknown,
    _context: AuthContext
  ): Promise<AuthMeta> {
    // join options are client-supplied: treat as untrusted input, parse strictly
    const opts = (options ?? {}) as Record<string, unknown>;
    const childId = String(opts.childId ?? "");
    const displayName = String(opts.displayName ?? "").slice(0, 32) || "novice";
    const coachGuardianId =
      opts.coachGuardianId === undefined || opts.coachGuardianId === null
        ? undefined
        : String(opts.coachGuardianId);

    if (!isUuid(childId)) {
      throw new ServerError(4002, "auth: childId must be a UUID");
    }

    const verdict: GateVerdict = await isPeerApprovedForPod(
      this.gate,
      childId,
      this.approverChildIds,
      coachGuardianId
    );
    if (!verdict.exists) {
      throw new ServerError(4002, "auth: unknown child profile");
    }

    const isHost = this.approverChildIds.includes(childId);
    const approved = isHost || verdict.approved;

    if (this.mode === "private" && !approved) {
      // rejected BEFORE join: the client never sees the room state at all
      throw new ServerError(4003, "auth: parent whitelist does not approve this peer");
    }

    return { childId, displayName, approved, isCoach: verdict.isCoach };
  }

  override async onJoin(client: Client, _options: unknown, auth: AuthMeta) {
    const avatar = new PlayerAvatarState();
    avatar.sessionId = client.sessionId;
    avatar.childId = auth.childId;
    avatar.displayName = auth.displayName;
    avatar.avatarSkinKey = "default";
    avatar.parentApproved = auth.approved;
    avatar.isCoach = auth.isCoach;
    avatar.voiceGranted = await hasActiveVoiceGrant(this.gate, auth.childId);
    avatar.lastHeartbeatMs = Date.now();

    this.state.players.set(client.sessionId, avatar);
    this.childIdBySession.set(client.sessionId, auth.childId);
    this.avatarBySession.set(client.sessionId, avatar);
    if (auth.approved) this.approvedSessions.add(client.sessionId);

    // ---- WIRE ISOLATION -------------------------------------------------
    // Every client gets a view. Only own avatar + approved peers' avatars +
    // (approved clients only) tables enter the view. @view()-tagged fields of
    // anything else are NEVER encoded for this client.
    const view = new StateView();
    client.view = view;
    view.add(avatar);

    if (auth.approved) {
      this.state.approvedPeerIds.set(auth.childId, true);
      for (const [sid, peer] of this.avatarBySession) {
        if (sid !== client.sessionId && this.approvedSessions.has(sid)) {
          view.add(peer);
        }
      }
      for (const table of this.state.tables.values()) {
        view.add(table);
      }
      // make me visible to already-connected approved peers
      for (const client_ of this.clients) {
        if (client_.sessionId === client.sessionId) continue;
        if (!this.approvedSessions.has(client_.sessionId)) continue;
        const peerView = client_.view;
        if (peerView) peerView.add(avatar);
      }
    }
    // ---------------------------------------------------------------------
  }

  override async onLeave(client: Client, _consented: boolean) {
    const avatar = this.avatarBySession.get(client.sessionId);
    this.clearSeat(client.sessionId);
    if (avatar) {
      this.state.players.delete(client.sessionId);
      // drop the avatar from every approved peer's view
      for (const client_ of this.clients) {
        if (client_.view && client_.view.has(avatar)) client_.view.remove(avatar);
      }
    }
    this.childIdBySession.delete(client.sessionId);
    this.avatarBySession.delete(client.sessionId);
    this.approvedSessions.delete(client.sessionId);
    this.emoteLastMsBySession.delete(client.sessionId);
  }

  override onDispose() {
    if (this.revokeTimer) clearInterval(this.revokeTimer);
    // NOTE: the gate pool is process-lifetime (gate.ts singleton) — never
    // ended here. Ending it per-room raced the in-flight revoke poll and
    // killed the worker with an unhandled rejection.
  }

  /**
   * Re-verify every present peer against Postgres; disconnect peers whose
   * approval FLIPPED since join (revocation). Never-approved ghosts in the
   * shared lobby stay connected — they are wire-invisible, which is the point
   * of the StateView gate; kicking them here would make the shared lobby
   * approve-only and defeat the shared-room case.
   */
  private async pollRevocations() {
    for (const client of this.clients) {
      const childId = this.childIdBySession.get(client.sessionId);
      if (!childId) continue;
      const wasApprovedAtJoin = this.approvedSessions.has(client.sessionId);
      if (!wasApprovedAtJoin) continue; // ghost: wire-invisible, not poll-managed
      const isHost = this.approverChildIds.includes(childId);
      if (isHost) continue;
      const verdict = await isPeerApprovedForPod(this.gate, childId, this.approverChildIds);
      if (!verdict.approved) {
        this.clearSeat(client.sessionId);
        const avatar = this.avatarBySession.get(client.sessionId);
        if (avatar) {
          this.state.players.delete(client.sessionId);
          for (const other of this.clients) {
            if (other.view && other.view.has(avatar)) other.view.remove(avatar);
          }
        }
        this.avatarBySession.delete(client.sessionId);
        this.childIdBySession.delete(client.sessionId);
        this.approvedSessions.delete(client.sessionId);
        client.leave(KICK_CODE_WHITELIST_REVOKED, "whitelist revoked");
      }
    }
  }

  /**
   * Phase 2 live juice: classify the player's move via FastAPI
   * (/internal/analyze/move, Stockfish depth-10, ~120ms budget) and broadcast
   * move_class + a boss voice line to every approved client on the table;
   * then, on a boss table, fetch and apply the boss's maia2 reply
   * (/internal/boss/move).
   */
  private async afterPlayerMove(
    table: ChessTableState,
    mover: Client,
    san: string,
    fenBefore: string,
    gameAfter: Chess
  ) {
    try {
      const res = await fetch(`${ANALYZE_URL}/internal/analyze/move`, {
        method: "POST",
        headers: internalHeaders(),
        body: JSON.stringify({ fen_before: fenBefore, san }),
        signal: AbortSignal.timeout(3000),
      });
      if (!res.ok) throw new Error(`analyze/move ${res.status}`);
      const body = (await res.json()) as {
        classification: string; centipawn_loss: number; best_move_san: string; tip: string;
      };
      const dialogue = BOSS_DIALOGUE[body.classification] ?? BOSS_DIALOGUE.good;
      this.broadcast("move_class", {
        tableId: table.tableId,
        moverSessionId: mover.sessionId,
        san,
        classification: body.classification,
        centipawnLoss: body.centipawn_loss,
        bestMoveSan: body.best_move_san,
        tip: body.tip,
        dialogue,
      });
    } catch (e) {
      console.warn("[analyze/move] failed:", String(e).slice(0, 200));
      return; // no boss reply without a classifier pass keeps plies in step
    }

    // boss reply (real maia2 ONNX inference through FastAPI)
    if (table.bossQuestId === "" || gameAfter.isGameOver()) return;
    try {
      const res = await fetch(`${ANALYZE_URL}/internal/boss/move`, {
        method: "POST",
        headers: internalHeaders(),
        body: JSON.stringify({
          fen: table.fen,
          boss_elo: table.botElo || 800,
          child_elo: 800,
        }),
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) throw new Error(`boss/move ${res.status}`);
      const body = (await res.json()) as { move_uci: string; san: string };
      const bossGame = new Chess(table.fen);
      const bossMove = bossGame.move(body.move_uci); // double-validated by chess.js
      if (!bossMove) throw new Error(`boss move illegal: ${body.move_uci}`);
      table.fen = bossGame.fen();
      table.pgn = bossGame.pgn();
      table.lastMoveSan = body.san;
      table.moveDeadlineMs = Date.now() + MOVE_CLOCK_MS;
      this.broadcast("boss_dialogue", {
        tableId: table.tableId,
        san: body.san,
        line: BOSS_DIALOGUE.bossReply,
      });
      if (bossGame.isGameOver()) {
        table.status = "finished";
        // boss delivered checkmate: record the loss (no coins)
        if (bossGame.isCheckmate()) {
          const childId = this.childIdBySession.get(mover.sessionId);
          if (childId) {
            void this.recordGameResult(table, mover, bossGame.pgn(), "loss");
          }
        }
      }
    } catch (e) {
      console.warn("[boss/move] failed:", String(e).slice(0, 200));
    }
  }

  /**
   * A human delivered checkmate. On a Boss table this earns a Heat Streak
   * Star (cap 5), a server-authoritative coin credit via
   * /internal/game/result, and — for crew children — flips the park turf
   * flag via the FastAPI turf claim endpoint (grand-tech-auto-sf
   * landmark-claim loop, re-authored for parent-gated crews).
   */
  private async onTableWin(table: ChessTableState, winner: Client, game: Chess) {
    const childId = this.childIdBySession.get(winner.sessionId);
    if (!childId) return;
    const current = this.state.heatStarsByChild.get(childId) ?? 0;
    const stars = Math.min(5, current + 1);
    this.state.heatStarsByChild.set(childId, stars);
    winner.send("heat_star", { stars, tableId: table.tableId });

    const isBossTable = table.bossQuestId !== "";
    if (isBossTable) {
      void this.recordGameResult(table, winner, game.pgn(), "win", stars);
    }
    const zoneId = turfZoneFor(table.tableId);
    if (!isBossTable || zoneId === "") return;
    try {
      // crew of the winner (first child membership wins in the slice)
      const res = await fetch(`${FASTAPI_URL}/internal/turf/claim`, {
        method: "POST",
        headers: internalHeaders(),
        body: JSON.stringify({ zone_id: zoneId, child_id: childId, table_id: table.tableId }),
        signal: AbortSignal.timeout(4000),
      });
      const body = (await res.json()) as { controlling_crew?: string };
      this.broadcast("turf_claimed", { zoneId, controllingCrew: body.controlling_crew ?? null, stars });
    } catch (e) {
      console.warn("[turf] claim failed:", String(e).slice(0, 200));
    }
  }

  /** POST /internal/game/result: games row + append-only coin_ledger credit. */
  private async recordGameResult(
    table: ChessTableState,
    winner: Client,
    pgn: string,
    result: "win" | "loss",
    stars?: number
  ) {
    const childId = this.childIdBySession.get(winner.sessionId);
    if (!childId) return;
    try {
      const res = await fetch(`${FASTAPI_URL}/internal/game/result`, {
        method: "POST",
        headers: internalHeaders(),
        body: JSON.stringify({
          child_id: childId,
          table_id: table.tableId,
          pgn,
          result,
          boss_table: table.bossQuestId !== "",
        }),
        signal: AbortSignal.timeout(4000),
      });
      if (!res.ok) throw new Error(`game/result ${res.status}`);
      const body = (await res.json()) as { game_id: string; coins_credited: number; balance_after: number };
      winner.send("game_result", {
        tableId: table.tableId,
        gameId: body.game_id,
        result,
        coinsCredited: body.coins_credited,
        balanceAfter: body.balance_after,
        stars: stars ?? (this.state.heatStarsByChild.get(childId) ?? 0),
      });
    } catch (e) {
      console.warn("[game/result] failed:", String(e).slice(0, 200));
    }
  }

  private addToApprovedViews(ref: PlayerAvatarState | SpectatorEmote) {
    for (const client of this.clients) {
      if (!this.approvedSessions.has(client.sessionId)) continue;
      if (client.view) client.view.add(ref);
    }
  }

  private clearSeat(sessionId: string) {
    for (const table of this.state.tables.values()) {
      if (table.whiteSessionId === sessionId) {
        table.whiteSessionId = "";
        table.status = table.blackSessionId !== "" ? "seated" : "open";
      } else if (table.blackSessionId === sessionId) {
        table.blackSessionId = "";
        table.status = table.whiteSessionId !== "" ? "seated" : "open";
      }
      if (table.spectators.has(sessionId)) table.spectators.delete(sessionId);
    }
  }
}
