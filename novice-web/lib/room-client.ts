/**
 * room-client.ts — Colyseus connection helper for the web client.
 *
 * The client never receives unapproved peer state (server-side @view() gating
 * in novice-rooms); whatever appears in room.state is, by construction,
 * approved-only. These interfaces mirror the wire schema for typing only.
 */
import { Client, type Room } from "colyseus.js";

// Phase 4A (redline §4): NO hardcoded localhost fallback in the client bundle —
// an unset NEXT_PUBLIC_ROOMS_URL must fail loudly at build/boot, not silently
// point production at a dev server.
export const ROOMS_URL: string =
  process.env.NEXT_PUBLIC_ROOMS_URL ?? "";

export interface PlayerAvatarView {
  sessionId: string;
  childId: string;
  displayName: string;
  avatarSkinKey: string;
  x: number;
  y: number;
  z: number;
  heading: number;
  isCoach: boolean;
  parentApproved: boolean;
  voiceGranted: boolean;
  lastHeartbeatMs: number;
}

export interface ChessTableView {
  tableId: string;
  zoneId: string;
  fen: string;
  pgn: string;
  lastMoveSan: string;
  status: "open" | "seated" | "playing" | "finished";
  moveDeadlineMs: number;
}

export interface HouseStateView {
  houseId: string;
  players: Record<string, PlayerAvatarView>;
  tables: Record<string, ChessTableView>;
  serverTimeMs: number;
  houseLockedByParent: boolean;
}

export interface JoinOptions {
  houseId: string;
  approverChildIds: string[];
  mode: "private" | "shared";
  childId: string;
  displayName: string;
  /** optional chess.js-validated puzzle start FEN for seeded boss raids */
  bossStartFen?: string;
}

export function newClient(): Client {
  if (!ROOMS_URL) {
    throw new Error("NEXT_PUBLIC_ROOMS_URL is not set — refusing to guess a rooms endpoint");
  }
  return new Client(ROOMS_URL);
}

export async function joinHouse(
  alias: "private_house" | "shared_lobby" | "walk_house" | "boss_raid" | "boss_raid_seeded",
  options: JoinOptions
): Promise<Room> {
  const client = newClient();
  return client.joinOrCreate(alias, options);
}
