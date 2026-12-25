/** bossNpc.ts — Street Boss NPC placement for the park block (client-only:
 * proximity prompt + minimap; rooms never read it). Phase 2.5: moved onto the
 * cobble pad left of the spawn sightline so frame 1 shows it unobstructed. */
export const BOSS_NPC = {
  name: "The Fork Wraith",
  x: -5.5,
  z: 3,
  /** boss table id in ChessHouseRoom; walking up + E routes to /table/[id] */
  tableId: "boss-fork-wraith",
  botElo: 800,
} as const;

/** Phase 4C: Bryant Park boss. botElo mirrors ChessHouseRoom's
 * "boss-trap-master" table (the value the room sends to the maia2 worker);
 * pytest test_phase4c asserts the two stay equal. */
export const TRAP_MASTER_NPC = {
  name: "The Trap Master",
  x: -4.5,
  z: -3,
  tableId: "boss-trap-master",
  botElo: 900,
} as const;

/** boss table ids → display + rig variant (used by /table) */
export const BOSS_TABLES: Record<string, { name: string; elo: number; variant: "wraith" | "trap" }> = {
  "boss-fork-wraith": { name: "The Fork Wraith", elo: BOSS_NPC.botElo, variant: "wraith" },
  "boss-trap-master": { name: "The Trap Master", elo: TRAP_MASTER_NPC.botElo, variant: "trap" },
};
