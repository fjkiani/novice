-- 001_novice_3d_world.sql
-- Novice 3D Chess World — canonical Postgres schema (Prompt 2 + Prompt 3 tables).
-- Target: PostgreSQL >= 15. Types are intentionally Postgres-native (UUID, JSONB,
-- TEXT[], TIMESTAMPTZ). This file must never be downgraded to SQLite.

BEGIN;

CREATE TABLE guardians (
    guardian_id      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email            TEXT NOT NULL UNIQUE,
    password_hash    TEXT NOT NULL,
    display_name     TEXT NOT NULL,
    is_verified      BOOLEAN NOT NULL DEFAULT FALSE,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE child_profiles (
    child_id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    guardian_id      UUID NOT NULL REFERENCES guardians(guardian_id) ON DELETE RESTRICT,
    display_name     TEXT NOT NULL,
    uscf_id          TEXT,
    uscf_rating      INTEGER CHECK (uscf_rating IS NULL OR uscf_rating BETWEEN 100 AND 3000),
    birth_year       SMALLINT CHECK (birth_year IS NULL OR birth_year BETWEEN 1995 AND 2024),
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_child_profiles_guardian ON child_profiles(guardian_id);

CREATE TABLE turf_zones (
    turf_zone_id     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    zone_name        TEXT NOT NULL,
    zone_type        TEXT NOT NULL CHECK (zone_type IN ('park','plaza','clubhouse','raid_arena')),
    geometry         JSONB NOT NULL DEFAULT '{}'::jsonb,
    grid_x           INTEGER NOT NULL,
    grid_z           INTEGER NOT NULL,
    controlling_crew_id UUID,
    defense_rating   INTEGER NOT NULL DEFAULT 0 CHECK (defense_rating BETWEEN 0 AND 100),
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (grid_x, grid_z)
);

CREATE TABLE crews (
    crew_id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    crew_name        TEXT NOT NULL UNIQUE,
    crew_type        TEXT NOT NULL CHECK (crew_type IN ('pod','school','coach_group')),
    home_zone_id     UUID REFERENCES turf_zones(turf_zone_id) ON DELETE SET NULL,
    created_by_guardian_id UUID NOT NULL REFERENCES guardians(guardian_id) ON DELETE RESTRICT,
    max_members      INTEGER NOT NULL DEFAULT 8 CHECK (max_members BETWEEN 2 AND 24),
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE crew_memberships (
    membership_id    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    crew_id          UUID NOT NULL REFERENCES crews(crew_id) ON DELETE CASCADE,
    member_type      TEXT NOT NULL CHECK (member_type IN ('child','guardian','coach')),
    child_id         UUID REFERENCES child_profiles(child_id) ON DELETE CASCADE,
    guardian_id      UUID REFERENCES guardians(guardian_id) ON DELETE CASCADE,
    member_role      TEXT NOT NULL DEFAULT 'member' CHECK (member_role IN ('owner','member','coach')),
    joined_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT crew_member_exactly_one_identity CHECK (
        (member_type = 'child' AND child_id IS NOT NULL AND guardian_id IS NULL)
        OR (member_type IN ('guardian','coach') AND guardian_id IS NOT NULL AND child_id IS NULL)
    ),
    CONSTRAINT crew_membership_unique_child UNIQUE (crew_id, child_id),
    CONSTRAINT crew_membership_unique_guardian UNIQUE (crew_id, guardian_id)
);

-- Parent gating: a child only renders/voices peers with an APPROVED whitelist row
-- granted by that child's guardian (direct, crew-wide, or coach scope).
CREATE TABLE parent_whitelist_approvals (
    approval_id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    approving_guardian_id UUID NOT NULL REFERENCES guardians(guardian_id) ON DELETE CASCADE,
    approving_child_id   UUID NOT NULL REFERENCES child_profiles(child_id) ON DELETE CASCADE,
    whitelisted_child_id UUID REFERENCES child_profiles(child_id) ON DELETE CASCADE,
    whitelisted_crew_id  UUID REFERENCES crews(crew_id) ON DELETE CASCADE,
    whitelisted_guardian_coach_id UUID REFERENCES guardians(guardian_id) ON DELETE CASCADE,
    scope                TEXT NOT NULL CHECK (scope IN ('direct_friend','crew','coach')),
    status               TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','revoked')),
    created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
    decided_at           TIMESTAMPTZ,
    CONSTRAINT whitelist_exactly_one_target CHECK (
        ((whitelisted_child_id IS NOT NULL)::int
       + (whitelisted_crew_id IS NOT NULL)::int
       + (whitelisted_guardian_coach_id IS NOT NULL)::int) = 1
    ),
    CONSTRAINT whitelist_scope_target_match CHECK (
        (scope = 'direct_friend' AND whitelisted_child_id IS NOT NULL)
        OR (scope = 'crew' AND whitelisted_crew_id IS NOT NULL)
        OR (scope = 'coach' AND whitelisted_guardian_coach_id IS NOT NULL)
    ),
    CONSTRAINT whitelist_decision_time CHECK (
        (status = 'pending' AND decided_at IS NULL)
        OR (status IN ('approved','revoked') AND decided_at IS NOT NULL)
    )
);
CREATE INDEX idx_whitelist_approving_child ON parent_whitelist_approvals(approving_child_id, status);

-- The approving child MUST belong to the approving guardian (composite FK guard).
CREATE TABLE livekit_voice_grants (
    grant_id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    child_id         UUID NOT NULL REFERENCES child_profiles(child_id) ON DELETE CASCADE,
    room_name        TEXT NOT NULL,
    token_jti        TEXT NOT NULL UNIQUE,
    granted_by_guardian_id UUID NOT NULL REFERENCES guardians(guardian_id) ON DELETE RESTRICT,
    expires_at       TIMESTAMPTZ NOT NULL,
    revoked_at       TIMESTAMPTZ,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT voice_grant_expiry CHECK (expires_at > created_at),
    CONSTRAINT voice_grant_revoked_after_created CHECK (revoked_at IS NULL OR revoked_at >= created_at)
);
CREATE INDEX idx_voice_grants_room ON livekit_voice_grants(room_name) WHERE revoked_at IS NULL;

CREATE TABLE games (
    game_id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    child_id         UUID NOT NULL REFERENCES child_profiles(child_id) ON DELETE RESTRICT,
    room_id          TEXT,
    pgn              TEXT NOT NULL,
    result           TEXT NOT NULL CHECK (result IN ('win','loss','draw','abandoned')),
    opponent_kind    TEXT NOT NULL DEFAULT 'boss_bot' CHECK (opponent_kind IN ('boss_bot','human_peer','coach','puzzle_rush')),
    boss_quest_id    UUID,
    played_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_games_child ON games(child_id, played_at DESC);

-- Server-authoritative blunder telemetry: written ONLY by the FastAPI
-- Stockfish UCI analyzer after a completed game. Append-only (trigger below).
CREATE TABLE blunder_telemetry (
    telemetry_id     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    game_id          UUID NOT NULL REFERENCES games(game_id) ON DELETE CASCADE,
    child_id         UUID NOT NULL REFERENCES child_profiles(child_id) ON DELETE CASCADE,
    move_number      INTEGER NOT NULL CHECK (move_number BETWEEN 1 AND 400),
    san_move         TEXT NOT NULL,
    fen_before       TEXT NOT NULL,
    fen_after        TEXT NOT NULL,
    centipawn_loss   INTEGER NOT NULL CHECK (centipawn_loss >= 0),
    motif            TEXT NOT NULL CHECK (motif IN (
                         'missed_fork','missed_pin','missed_skewer','hung_piece',
                         'hung_queen','back_rank_mate','mate_threat_missed',
                         'endgame_slip','other')),
    motif_tags       TEXT[] NOT NULL DEFAULT '{}',
    engine_eval_before_cp INTEGER,
    engine_eval_after_cp  INTEGER,
    analysis_meta    JSONB NOT NULL DEFAULT '{}'::jsonb,
    analyzed_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_blunder_child_recent ON blunder_telemetry(child_id, analyzed_at DESC);
CREATE INDEX idx_blunder_motif ON blunder_telemetry(child_id, motif);
CREATE INDEX idx_blunder_tags ON blunder_telemetry USING gin (motif_tags);

CREATE TABLE inventory_items (
    item_id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    item_key         TEXT NOT NULL UNIQUE,
    display_name     TEXT NOT NULL,
    category         TEXT NOT NULL CHECK (category IN ('skin','army_set','clubhouse_upgrade','emote','avatar_item')),
    rarity           TEXT NOT NULL DEFAULT 'common' CHECK (rarity IN ('common','rare','epic','legendary')),
    asset_uri        TEXT NOT NULL,
    price_coins      INTEGER NOT NULL CHECK (price_coins >= 0),
    metadata         JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    -- Economy rule: purchasable items are cosmetics only; nothing here can
    -- alter engine strength, ELO, hints or XP rates.
    is_gameplay_affecting BOOLEAN NOT NULL DEFAULT FALSE CHECK (is_gameplay_affecting = FALSE)
);

CREATE TABLE player_inventory (
    holding_id       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    child_id         UUID NOT NULL REFERENCES child_profiles(child_id) ON DELETE CASCADE,
    item_id          UUID NOT NULL REFERENCES inventory_items(item_id) ON DELETE RESTRICT,
    acquired_via     TEXT NOT NULL CHECK (acquired_via IN ('puzzle_streak','match_completed','boss_raid_cleared','subscription_grant','parent_gift')),
    acquired_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (child_id, item_id)
);

-- Append-only coin ledger. Balance is derived (balance_after chain), never stored
-- as a mutable column; triggers forbid UPDATE and DELETE.
CREATE TABLE coin_ledger (
    entry_id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    child_id         UUID NOT NULL REFERENCES child_profiles(child_id) ON DELETE RESTRICT,
    delta            INTEGER NOT NULL CHECK (delta <> 0),
    reason           TEXT NOT NULL CHECK (reason IN (
                         'puzzle_solved','match_completed','boss_raid_cleared',
                         'cosmetic_purchase','subscription_grant','parent_gift')),
    ref_type         TEXT NOT NULL,
    ref_id           UUID,
    balance_after    INTEGER NOT NULL CHECK (balance_after >= 0),
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_coin_ledger_child ON coin_ledger(child_id, entry_id DESC);

CREATE TABLE novice_pass_subscriptions (
    subscription_id  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    guardian_id      UUID NOT NULL REFERENCES guardians(guardian_id) ON DELETE RESTRICT,
    child_id         UUID NOT NULL REFERENCES child_profiles(child_id) ON DELETE CASCADE,
    plan             TEXT NOT NULL CHECK (plan IN ('monthly','annual')),
    status           TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','cancelled','expired')),
    started_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at       TIMESTAMPTZ NOT NULL,
    cancelled_at     TIMESTAMPTZ,
    CONSTRAINT pass_expiry_order CHECK (expires_at > started_at),
    CONSTRAINT pass_cancel_time CHECK (cancelled_at IS NULL OR cancelled_at >= started_at)
);
CREATE INDEX idx_pass_child_active ON novice_pass_subscriptions(child_id) WHERE status = 'active';

-- A boss quest is generated from the child's top recurring blunder motifs
-- (last 5 analyzed games) and plays out against a calibrated maia2 bot.
CREATE TABLE boss_quests (
    quest_id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    child_id         UUID NOT NULL REFERENCES child_profiles(child_id) ON DELETE CASCADE,
    boss_name        TEXT NOT NULL,
    narrative        JSONB NOT NULL,
    start_fen        TEXT NOT NULL,
    bot_model        TEXT NOT NULL CHECK (bot_model IN ('maia2_rapid','maia2_blitz')),
    bot_elo          INTEGER NOT NULL CHECK (bot_elo BETWEEN 250 AND 1500),
    target_motifs    TEXT[] NOT NULL,
    source_telemetry_ids UUID[] NOT NULL DEFAULT '{}',
    xp_reward        INTEGER NOT NULL CHECK (xp_reward > 0),
    coin_reward      INTEGER NOT NULL CHECK (coin_reward > 0),
    status           TEXT NOT NULL DEFAULT 'offered' CHECK (status IN ('offered','active','won','lost','expired')),
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at       TIMESTAMPTZ NOT NULL,
    CONSTRAINT quest_expiry CHECK (expires_at > created_at)
);
CREATE INDEX idx_quests_child ON boss_quests(child_id, created_at DESC);

-- Link resolved boss quests back to the game that settled them.
ALTER TABLE games
    ADD CONSTRAINT games_boss_quest_fk FOREIGN KEY (boss_quest_id)
    REFERENCES boss_quests(quest_id) ON DELETE SET NULL;

ALTER TABLE turf_zones
    ADD CONSTRAINT turf_controlling_crew_fk FOREIGN KEY (controlling_crew_id)
    REFERENCES crews(crew_id) ON DELETE SET NULL;

-- ---------- Append-only enforcement ----------
CREATE OR REPLACE FUNCTION forbid_mutation() RETURNS trigger AS $$
BEGIN
    RAISE EXCEPTION 'table % is append-only: % on existing rows is forbidden',
        TG_TABLE_NAME, TG_OP;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER coin_ledger_append_only
    BEFORE UPDATE OR DELETE ON coin_ledger
    FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

CREATE TRIGGER blunder_telemetry_append_only
    BEFORE UPDATE OR DELETE ON blunder_telemetry
    FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

-- ---------- Coin balance chain ----------
CREATE OR REPLACE FUNCTION set_coin_balance_after() RETURNS trigger AS $$
DECLARE
    prev_balance INTEGER;
BEGIN
    SELECT balance_after INTO prev_balance
    FROM coin_ledger
    WHERE child_id = NEW.child_id
    ORDER BY entry_id DESC
    LIMIT 1;

    IF NEW.reason = 'cosmetic_purchase' AND NEW.delta > 0 THEN
        RAISE EXCEPTION 'cosmetic_purchase must debit coins (delta <= 0), got %', NEW.delta;
    END IF;

    NEW.balance_after := COALESCE(prev_balance, 0) + NEW.delta;
    IF NEW.balance_after < 0 THEN
        RAISE EXCEPTION 'insufficient coins: balance would go negative (% + %)',
            COALESCE(prev_balance, 0), NEW.delta;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER coin_ledger_balance
    BEFORE INSERT ON coin_ledger
    FOR EACH ROW EXECUTE FUNCTION set_coin_balance_after();

-- ---------- Whitelist guard: approving child must belong to approving guardian ----------
CREATE OR REPLACE FUNCTION check_whitelist_guardianship() RETURNS trigger AS $$
DECLARE
    n INTEGER;
BEGIN
    SELECT COUNT(*) INTO n FROM child_profiles
    WHERE child_id = NEW.approving_child_id
      AND guardian_id = NEW.approving_guardian_id;
    IF n = 0 THEN
        RAISE EXCEPTION 'whitelist rejected: child % does not belong to guardian %',
            NEW.approving_child_id, NEW.approving_guardian_id;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER whitelist_guardianship_guard
    BEFORE INSERT OR UPDATE ON parent_whitelist_approvals
    FOR EACH ROW EXECUTE FUNCTION check_whitelist_guardianship();

-- ---------- Seed: starter cosmetic catalogue (cosmetics-only, no pay-to-win) ----------
INSERT INTO inventory_items (item_key, display_name, category, rarity, asset_uri, price_coins, metadata) VALUES
  ('skin_knight_copper','Copper Knight','skin','common','/assets/cc0/kenney/chess/skin_knight_copper.glb',150,'{"source":"kenney_cc0"}'),
  ('army_felt_animals','Felt Animal Army','army_set','rare','/assets/cc0/quaternius/animals/felt_army.glb',400,'{"source":"quaternius_cc0"}'),
  ('emote_gg_wave','GG Wave','emote','common','/assets/cc0/kenney/emotes/gg_wave.glb',50,'{"source":"kenney_cc0"}'),
  ('clubhouse_bookshelf','Grandmaster Bookshelf','clubhouse_upgrade','rare','/assets/cc0/kenney/furniture/bookshelf.glb',600,'{"source":"kenney_cc0"}');

COMMIT;
