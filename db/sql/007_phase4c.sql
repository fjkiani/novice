-- 007_phase4c.sql — Phase 4C (arcade hub + trainer fix). Idempotent.
--
-- blunder_cards.threat_uci: the OPPONENT's best reply if the kid passed
--   (null-move analysis on fen_before), drawn as the trainer's red threat arrow.
--   '' when no engine was available at mint time (honest empty, never guessed).
-- mission_runs.streak / best_streak: consecutive puzzles cracked without a
--   strike in a Vault Heist run, persisted server-side so the console's streak
--   counter is server state, not client bookkeeping. (Display only — the coin
--   payout rule is unchanged: 50 - 10 x strikes.)
BEGIN;

ALTER TABLE blunder_cards ADD COLUMN IF NOT EXISTS threat_uci TEXT NOT NULL DEFAULT '';
ALTER TABLE mission_runs  ADD COLUMN IF NOT EXISTS streak      INTEGER NOT NULL DEFAULT 0;
ALTER TABLE mission_runs  ADD COLUMN IF NOT EXISTS best_streak INTEGER NOT NULL DEFAULT 0;

COMMIT;
