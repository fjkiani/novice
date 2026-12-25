-- 005_uscf.sql — Phase 4A: US Chess Federation rating cache + Lichess link.
-- Privacy: ONLY uscf_id, per-system rating numbers, affiliate name and
-- sync metadata are stored. Birth year and gender are never requested,
-- never stored, and never returned (asserted in tests).
BEGIN;

CREATE TABLE IF NOT EXISTS guardian_uscf_ratings (
    guardian_id    UUID PRIMARY KEY REFERENCES guardians(guardian_id) ON DELETE CASCADE,
    uscf_id        TEXT NOT NULL,
    ratings        JSONB NOT NULL,      -- [{system, rating, label}] per USCF v2
    affiliate_name TEXT,
    source_status  TEXT NOT NULL,       -- 'live' | 'dry_run' | 'error'
    last_synced_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS guardian_lichess_links (
    guardian_id    UUID PRIMARY KEY REFERENCES guardians(guardian_id) ON DELETE CASCADE,
    lichess_username TEXT NOT NULL,
    quest_seed     JSONB,               -- Day-1 Fork Wraith quest seed (public data only)
    etag           TEXT,                -- conditional-GET cache
    last_synced_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMIT;
