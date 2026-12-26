"use client";
/**
 * missionData.ts — typed loader for the city-missions data file.
 *
 * Single source of truth: public/geodata/city_missions/city_missions_data.json
 * (built ONCE from saved audit payloads — wg9x-4ke6 schools, Lichess CC0
 * knightEndgame puzzle slice, Stockfish-verified traps). The game never calls
 * Socrata/MTA at runtime; the FastAPI worker reads the SAME file for
 * server-side move verification, so client and server can never diverge.
 */
import { latLonToENU } from "./geo";

export interface SchoolAnchor {
  school_id: string;      // wg9x-4ke6 location_code, e.g. "M041"
  location_name: string;  // verbatim from the payload (may be source-truncated)
  address: string;
  lat: number;
  lon: number;
  grades_final_text: string;
  location_category_description: string;
  enu: { x: number; z: number };
}

export interface KnightPuzzle {
  puzzle_id: string;      // Lichess PuzzleId (CC0 slice)
  fen_before: string;     // position BEFORE the opponent's blunder
  setup_move_uci: string; // blunder, auto-played before the kid sees the board
  solution_uci: string[]; // alternating kid / opponent
  rating: number;
  themes: string;
  game_url: string;
}

export interface VerifiedTrap {
  trap_id: string;
  name: string;
  eco: string;
  color: "white" | "black";
  punish_fen: string;     // position AFTER the watch phase
  punish_uci: string;     // the one move that reverses the trap
  punish_san: string;
  watch_san: string[];
  watch_uci: string[];
  engine_note: string;
  verify_depth: number;
  source: string;
}

export interface CityMissionData {
  _provenance: {
    schools: string; puzzles: string; traps: string; anchors: string;
    attribution: string; enu_origin: { lat: number; lon: number; note: string };
  };
  schools: SchoolAnchor[];
  knight_tour: {
    anchor: MissionAnchor;
    puzzles: KnightPuzzle[];
    boost_seconds: number;
    speed_multiplier: number;
    coins: number;
  };
  dashboard_trap: {
    anchor: MissionAnchor;
    traps: VerifiedTrap[];
    express_flag: string;
    coins: number;
  };
  school_banner: { coins: number; puzzles: KnightPuzzle[] };
}

export interface MissionAnchor {
  label: string;
  station: string;
  lat: number;
  lon: number;
  enu: { x: number; z: number };
}

export const CITY_DATA_URL = "/geodata/city_missions/city_missions_data.json";

let cache: CityMissionData | null = null;

/** Fetch (and module-cache) the shipped data file. Rejects honestly on
 * network failure — the layer renders an honest "data unavailable" state. */
export async function loadCityMissionData(): Promise<CityMissionData> {
  if (cache) return cache;
  const res = await fetch(CITY_DATA_URL);
  if (!res.ok) throw new Error(`city_missions_data.json ${res.status}`);
  cache = (await res.json()) as CityMissionData;
  return cache;
}

/** Deterministic daily rotation across a list (catch-the-trap pattern). */
export function pickDaily<T>(items: T[]): T {
  if (items.length === 0) throw new Error("pickDaily: empty list");
  const day = Math.floor(Date.now() / 86_400_000);
  return items[day % items.length] as T;
}

/** Re-project an anchor's raw lat/lon through the local ENU formula. */
export function anchorENU(lat: number, lon: number) {
  return latLonToENU(lat, lon);
}
