-- 004_puzzles.sql — Phase 4A: CC0 Lichess puzzle slice + solve tracking.
-- Slice: 2,000 puzzles from the official Lichess puzzle database (CC0-1.0),
-- rated 400-1200, RatingDeviation <= 90, NbPlays >= 100, themes limited to the
-- seven kid-safe motifs; seeded by scripts/seed_lichess_cc0.py.
-- Format note: the CSV FEN is the position BEFORE the opponent's blunder;
-- setup_move_uci = Moves[0] must be auto-played before the kid sees the board.
BEGIN;

CREATE TABLE IF NOT EXISTS puzzles (
    puzzle_id      TEXT PRIMARY KEY,          -- Lichess PuzzleId
    fen_before     TEXT NOT NULL,             -- CSV FEN (pre-blunder)
    setup_move_uci TEXT NOT NULL,             -- Moves[0], opponent's blunder
    solution_uci   TEXT[] NOT NULL,           -- Moves[1:], alternating kid/opponent
    rating         INTEGER NOT NULL,
    rating_deviation INTEGER NOT NULL,
    themes         TEXT[] NOT NULL,
    popularity     INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS puzzle_solves (
    child_id    UUID NOT NULL REFERENCES child_profiles(child_id) ON DELETE CASCADE,
    puzzle_id   TEXT NOT NULL REFERENCES puzzles(puzzle_id) ON DELETE CASCADE,
    solved_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    coins_awarded INTEGER NOT NULL CHECK (coins_awarded >= 0),
    PRIMARY KEY (child_id, puzzle_id)
);

CREATE INDEX IF NOT EXISTS idx_puzzles_rating_theme ON puzzles USING gin (themes);
CREATE INDEX IF NOT EXISTS idx_puzzles_rating ON puzzles (rating);

COMMIT;
