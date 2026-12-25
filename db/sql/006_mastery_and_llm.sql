-- 006_mastery_and_llm.sql — Phase 4B: Mistake-to-Mastery + missions + grounded LLM loop.
--
-- blunder_cards: personal replay cards minted from REAL game mistakes (Stockfish-
-- verified blunders/mistakes in `games`). SRS schedule 10m -> 1d -> 3d -> 7d ->
-- 16d -> 35d (box 1..6); 3 consecutive clean reviews = MASTERED + bonus coins.
-- The card serves the position ONE MOVE BEFORE the blunder with a motif warning
-- (Threat / Hanging / Plan) and tracks hope-chess reviews (kid moved while the
-- opponent threat was still live).
--
-- llm_commentary_cache: keyed by SHA-256(fen + motif + role + move) — the second
-- identical request costs ZERO LLM calls (proven in pytest).
--
-- zie_training_records: every VERIFIED, grounded coaching output is persisted so
-- we own the clean fine-tuning dataset (ZIE double-dip).
--
-- mission_runs: server-authoritative mission sessions (Vault Heist, Catch the
-- Trap) — timers and strikes live server-side, never in the client.
BEGIN;

CREATE TABLE IF NOT EXISTS blunder_cards (
    card_id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    child_id        UUID NOT NULL REFERENCES child_profiles(child_id) ON DELETE CASCADE,
    game_id         UUID REFERENCES games(game_id) ON DELETE SET NULL,
    ply             INTEGER NOT NULL,
    fen_before      TEXT NOT NULL,            -- one move BEFORE the kid's mistake
    played_uci      TEXT NOT NULL,            -- what the kid actually played
    best_uci        TEXT NOT NULL,            -- engine best move
    motif           TEXT NOT NULL,            -- threat | hanging | plan | fork | pin | skewer | backRankMate | hangingPiece | mateIn1 | mateIn2
    warning_kind    TEXT NOT NULL CHECK (warning_kind IN ('Threat','Hanging','Plan')),
    cp_loss         INTEGER NOT NULL,
    box             INTEGER NOT NULL DEFAULT 1 CHECK (box BETWEEN 1 AND 6),
    due_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    clean_streak    INTEGER NOT NULL DEFAULT 0,
    hope_count      INTEGER NOT NULL DEFAULT 0,   -- reviews while a threat was live and unaddressed
    mastered        BOOLEAN NOT NULL DEFAULT false,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_blunder_cards_due ON blunder_cards (child_id, due_at) WHERE mastered = false;
CREATE INDEX IF NOT EXISTS idx_blunder_cards_motif ON blunder_cards (child_id, motif) WHERE mastered = false;

CREATE TABLE IF NOT EXISTS blunder_reviews (
    review_id    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    card_id      UUID NOT NULL REFERENCES blunder_cards(card_id) ON DELETE CASCADE,
    reviewed_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    outcome      TEXT NOT NULL CHECK (outcome IN ('clean','solved_alt','wrong','hope')),
    interval_after TEXT NOT NULL           -- '10m' | '1d' | ... (receipt-auditable)
);

CREATE TABLE IF NOT EXISTS llm_commentary_cache (
    cache_key     TEXT PRIMARY KEY,          -- hex sha256(fen + motif + role + move)
    fen           TEXT NOT NULL,
    motif         TEXT NOT NULL,
    role          TEXT NOT NULL,             -- 'kid' | 'parent' (voice/tone)
    move_uci      TEXT NOT NULL,
    commentary    TEXT NOT NULL,
    model         TEXT NOT NULL,             -- 'openrouter/...' or 'dry_run_template'
    grounded      BOOLEAN NOT NULL DEFAULT true,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS zie_training_records (
    record_id   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    child_id    UUID REFERENCES child_profiles(child_id) ON DELETE SET NULL,
    cache_key   TEXT NOT NULL,
    fen         TEXT NOT NULL,
    motif       TEXT NOT NULL,
    role        TEXT NOT NULL,
    move_uci    TEXT NOT NULL,
    commentary  TEXT NOT NULL,
    model       TEXT NOT NULL,
    validator   JSONB NOT NULL,              -- {moves_parsed: [...], squares: [...], rejected: null|reason}
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS mission_runs (
    run_id        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    child_id      UUID NOT NULL REFERENCES child_profiles(child_id) ON DELETE CASCADE,
    mission_kind  TEXT NOT NULL CHECK (mission_kind IN ('vault_heist','catch_the_trap')),
    status        TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','won','lost','expired')),
    content       JSONB NOT NULL,            -- {puzzle_ids: [...]} | {trap_id: ...}
    cursor        INTEGER NOT NULL DEFAULT 0,
    strikes       INTEGER NOT NULL DEFAULT 0,
    started_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    deadline_at   TIMESTAMPTZ,               -- Vault Heist ticking clock (server-authoritative)
    finished_at   TIMESTAMPTZ,
    coins_awarded INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_mission_runs_child ON mission_runs (child_id, status);

COMMIT;

-- 006b: new coin-ledger reasons for mastery bonuses and mission payouts.
ALTER TABLE coin_ledger DROP CONSTRAINT coin_ledger_reason_check;
ALTER TABLE coin_ledger ADD CONSTRAINT coin_ledger_reason_check CHECK (reason IN (
    'puzzle_solved','match_completed','boss_raid_cleared',
    'cosmetic_purchase','subscription_grant','parent_gift',
    'mastery_bonus','mission_reward'));
