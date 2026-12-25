/**
 * ChessHouseState.ts — authoritative Colyseus room state for the Novice
 * 3D Chess World house/pod room, with WIRE-LEVEL parent gating.
 *
 * Wire-isolation contract (colyseus 0.16.5 / @colyseus/schema 3.0.76):
 *  - Every field of a child's personal state (PlayerAvatarState, SpectatorEmote)
 *    carries the `@view()` tag. The schema encoder routes tagged-field
 *    operations to `filteredChanges`, which are encoded ONLY for clients whose
 *    `StateView` contains the owning instance (Encoder.js line 40 skips
 *    invisible change trees entirely; Schema.$filter gates tagged fields on
 *    `view.isChangeTreeVisible`).
 *  - `players` and `ChessTableState.spectators` are `@view()`-tagged
 *    MapSchema fields, so even the *keys* (session ids) of invisible peers are
 *    never serialized (MapSchema.$filter checks the child instance's change
 *    tree visibility per view).
 *  - The room assigns `client.view = new StateView()` on every join and adds
 *    ONLY the client's own avatar plus avatars/tables of peers whose
 *    parent_whitelist_approvals status is 'approved'. An unapproved client
 *    therefore cannot decode any peer's state — not empty values, no state
 *    at all — because the operations never reach the wire.
 *
 * Matches db/sql/001_novice_3d_world.sql and fastapi/app schemas.
 */
import { ArraySchema, MapSchema, Schema, type, view } from "@colyseus/schema";

export type SeatSide = "white" | "black";

export class SpectatorEmote extends Schema {
  /** peer session id of the sender */
  @view() @type("string") peerId = "";
  /** inventory item key of the emote (cosmetic, CC0/Kenney asset key) */
  @view() @type("string") emoteKey = "";
  /** table the emote was aimed at ("" = house-wide) */
  @view() @type("string") tableId = "";
  @view() @type("int64") atMs = 0;
}

export class PlayerAvatarState extends Schema {
  @view() @type("string") sessionId = "";
  /** child_profiles.child_id (UUID); empty for a vetted coach ghost */
  @view() @type("string") childId = "";
  @view() @type("string") displayName = "";
  /** cosmetic avatar skin; never affects engine strength */
  @view() @type("string") avatarSkinKey = "";
  /** world position of the avatar in the 3D hub */
  @view() @type("float32") x = 0;
  @view() @type("float32") y = 0;
  @view() @type("float32") z = 0;
  @view() @type("float32") heading = 0;
  @view() @type("boolean") isCoach = false;
  /** true only when the Postgres whitelist gate approved this peer */
  @view() @type("boolean") parentApproved = false;
  /** true only when a non-revoked, non-expired livekit_voice_grants row exists */
  @view() @type("boolean") voiceGranted = false;
  @view() @type("int64") lastHeartbeatMs = 0;
}

export class ChessTableState extends Schema {
  @type("string") tableId = "";
  /** turf_zones grid identity this table sits on (e.g. "park-1:2,3") */
  @type("string") zoneId = "";
  /** authoritative position; only room-authority writes pass chess.js validation */
  @type("string") fen = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
  @type("string") pgn = "";
  @type("string") lastMoveSan = "";
  /** seat session ids are @view()-tagged: ghosts never learn who sits where */
  @view() @type("string") whiteSessionId = "";
  @view() @type("string") blackSessionId = "";
  @type("string") status: "open" | "seated" | "playing" | "finished" = "open";
  /** boss raid tables reference boss_quests.quest_id; "" for friendlies */
  @type("string") bossQuestId = "";
  /** calibrated maia2 bot, if this is a raid table */
  @type("string") botModel = "";
  @type("int32") botElo = 0;
  /** unix ms; server enforces per-move clock */
  @type("int64") moveDeadlineMs = 0;
  /** spectator avatars — @view()-tagged: invisible to unapproved ghosts */
  @view() @type({ map: PlayerAvatarState }) spectators = new MapSchema<PlayerAvatarState>();
  @view() @type({ array: SpectatorEmote }) emotes = new ArraySchema<SpectatorEmote>();
}

export class ChessHouseState extends Schema {
  /** id of this house/pod instance */
  @type("string") houseId = "";
  /**
   * owning guardian (host). Written ONLY in private mode (where every
   * connected client is whitelist-approved); left "" in shared-lobby mode so
   * the guardian UUID never reaches unapproved clients (untagged root fields
   * serialize to everyone — that is exactly why this field is mode-gated).
   */
  @type("string") hostGuardianId = "";
  /**
   * peers cleared by parent-gating. Populated only in private mode (all
   * clients approved — no leak); kept empty in shared mode so ghost clients
   * cannot enumerate approved child ids over the wire.
   */
  @type({ map: "boolean" }) approvedPeerIds = new MapSchema<boolean>();
  /** WIRE-GATED: @view() on the map means even map keys of invisible peers are never encoded */
  @view() @type({ map: PlayerAvatarState }) players = new MapSchema<PlayerAvatarState>();
  /**
   * Heat Streak Stars (1-5) per childId — the Novice rewrite of midnight-grid's
   * wanted-stars mechanic (MIT, mikenevermiss/midnight-grid): stars are EARNED
   * by beating Street Boss / park tables, never by misbehaving. WIRE-GATED.
   */
  @view() @type({ map: "int8" }) heatStarsByChild = new MapSchema<number>();
  @type({ map: ChessTableState }) tables = new MapSchema<ChessTableState>();
  @view() @type({ array: SpectatorEmote }) houseEmotes = new ArraySchema<SpectatorEmote>();
  @type("int64") serverTimeMs = 0;
  /** set when the hosting guardian pauses the whole pod (bedtime lock) */
  @type("boolean") houseLockedByParent = false;
}

// ---------------------------------------------------------------------------
// Client -> server message payloads (intents; every handler re-checks authority)
// ---------------------------------------------------------------------------
export interface WalkUpTableMessage { tableId: string; side: SeatSide; }
export interface SpectateTableMessage { tableId: string; }
export interface SendEmoteMessage { emoteKey: string; tableId: string; }
export interface MakeMoveMessage { tableId: string; san: string; clientClockMs: number; }
export interface LeaveTableMessage { tableId: string; }

/** Server -> client broadcast when the FastAPI analyzer finishes post-game. */
export interface QuestOfferBroadcast {
  questId: string;
  bossName: string;
  botModel: string;
  botElo: number;
  targetMotifs: string[];
  expiresAtIso: string;
}
