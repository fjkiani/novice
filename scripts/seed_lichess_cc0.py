#!/usr/bin/env python3
"""seed_lichess_cc0.py — Phase 4A.

Loads the committed CC0-1.0 Lichess puzzle slice (db/seed/lichess_puzzles_2000.csv)
into the `puzzles` table.

Format (official Lichess puzzle database):
  Columns: PuzzleId,FEN,Moves,Rating,RatingDeviation,Popularity,NbPlays,Themes,GameUrl,OpeningTags,DailyDate
  FEN is the position BEFORE the opponent's blunder. Moves[0] is the opponent's
  setup move (auto-played before the kid sees the board); Moves[1:] is the
  solution line, alternating kid / opponent / kid ...

Source: https://database.lichess.org/ — License: CC0-1.0 (see assets/licenses/)
Usage: python3 scripts/seed_lichess_cc0.py   (env: DATABASE_URL)
"""
import csv
import os
import sys

import psycopg

SLICE = os.path.join(os.path.dirname(__file__), "..", "db", "seed", "lichess_puzzles_2000.csv")

def main() -> int:
    if not os.path.exists(SLICE):
        print(f"slice CSV missing: {SLICE}", file=sys.stderr); return 1
    rows = []
    with open(SLICE, newline="") as f:
        for r in csv.DictReader(f):
            moves = r["Moves"].split(" ")
            rows.append((r["PuzzleId"], r["FEN"], moves[0], moves[1:],
                         int(r["Rating"]), int(r["RatingDeviation"]),
                         r["Themes"].split(" "), int(r["Popularity"])))
    with psycopg.connect(os.environ.get("DATABASE_URL")) as conn, conn.cursor() as cur:
        cur.executemany(
            """INSERT INTO puzzles (puzzle_id, fen_before, setup_move_uci, solution_uci,
                                    rating, rating_deviation, themes, popularity)
               VALUES (%s,%s,%s,%s,%s,%s,%s,%s)
               ON CONFLICT (puzzle_id) DO NOTHING""",
            [(r[0], r[1], r[2], r[3], r[4], r[5], r[6], r[7]) for r in rows],
        )
        cur.execute("SELECT count(*) FROM puzzles")
        n = cur.fetchone()[0]
    print(f"[seed] puzzles in table: {n} (slice rows: {len(rows)})")
    return 0

if __name__ == "__main__":
    sys.exit(main())
