-- 008_city_missions.sql — Schools child (Phase 5A /city corridor missions).
-- Real school campuses: NYC Open Data wg9x-4ke6 "2019-2020 School Locations",
-- 5 elementary/middle schools nearest the corridor spine, deduped by
-- location_code, copied verbatim from the saved audit payload
-- sources/nyc_apis/pois/schools_manhattan_elem_middle_wg9x-4ke6.json.
-- enu_x_m / enu_z_m: local ENU metres, origin Bryant Park (40.7536, -73.9832)
-- per SYNTHESIS.md; world z = -north (e2e/walk.ts "w = z-" convention).
-- Payout constants are mirrored in fastapi/app/city_missions.py (SCHOOL_BANNER_COINS).
BEGIN;

CREATE TABLE IF NOT EXISTS city_schools (
    school_id         TEXT PRIMARY KEY,            -- wg9x-4ke6 location_code, e.g. 'M041'
    location_name     TEXT NOT NULL,
    address           TEXT NOT NULL,
    latitude          DOUBLE PRECISION NOT NULL,
    longitude         DOUBLE PRECISION NOT NULL,
    grades_final_text TEXT NOT NULL,
    enu_x_m           DOUBLE PRECISION NOT NULL,
    enu_z_m           DOUBLE PRECISION NOT NULL,
    source_dataset    TEXT NOT NULL DEFAULT 'wg9x-4ke6'
);

-- One row per (kid, school): the PK makes POST claim idempotent.
CREATE TABLE IF NOT EXISTS city_school_claims (
    child_id    UUID NOT NULL REFERENCES child_profiles(child_id) ON DELETE CASCADE,
    school_id   TEXT NOT NULL REFERENCES city_schools(school_id) ON DELETE CASCADE,
    crew_color  TEXT NOT NULL,
    claimed_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (child_id, school_id)
);

-- One completion row per (kid, mission). payload carries the events other
-- systems consume: cab_boost_until (Vehicles), express_unlocked (Transit).
CREATE TABLE IF NOT EXISTS city_mission_state (
    child_id      UUID NOT NULL REFERENCES child_profiles(child_id) ON DELETE CASCADE,
    mission_key   TEXT NOT NULL CHECK (mission_key IN ('knights_tour_cab', 'dashboard_trap_turbo')),
    status        TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('completed')),
    coins_awarded INTEGER NOT NULL DEFAULT 0 CHECK (coins_awarded >= 0),
    payload       JSONB NOT NULL DEFAULT '{}'::jsonb,
    completed_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (child_id, mission_key)
);

CREATE INDEX IF NOT EXISTS idx_city_school_claims_school ON city_school_claims (school_id);

INSERT INTO city_schools (school_id, location_name, address, latitude, longitude,
                          grades_final_text, enu_x_m, enu_z_m, source_dataset)
VALUES
    ('M041', 'P.S. 041 Greenwich Village', '116 WEST  11 STREET',
     40.73545, -73.999094, 'PK,0K,01,02,03,04,05', -1763.87, 2015.54, 'wg9x-4ke6'),
    ('M174', 'Success Academy Union Square (Manhattan 1)', '40 IRVING PLACE',
     40.735361, -73.987064, '0K,01,02,03,04,05,06,07,08,09,10,11,12', -428.82, 2025.43, 'wg9x-4ke6'),
    ('M340', 'Sixth Avenue Elementary School', '590 SIXTH AVENUE',
     40.739145, -73.995534, '0K,01,02,03,04,05', -1368.79, 1605.22, 'wg9x-4ke6'),
    ('M347', 'The 47 American Sign Language & English Lower Scho', '223 EAST 23 STREET',
     40.738374, -73.981329, 'PK,0K,01,02,03,04,05,06,07,08', 207.64, 1690.83, 'wg9x-4ke6'),
    ('M442', 'Ballet Tech, NYC Public School for Dance', '890 BROADWAY',
     40.738521, -73.989481, '04,05,06,07,08', -697.05, 1674.51, 'wg9x-4ke6')
ON CONFLICT (school_id) DO NOTHING;

-- enu values: corridor-locked meridian-series projection (reprojected from the
-- original naive equirectangular bake by novice-web/scripts/nyc_build/reproject_5a.py,
-- 2026-12-26; matches public/geodata/city_missions/city_missions_data.json).

-- city payouts need their own ledger reasons (006's allowlist is 004-era)
ALTER TABLE coin_ledger DROP CONSTRAINT coin_ledger_reason_check;
ALTER TABLE coin_ledger ADD CONSTRAINT coin_ledger_reason_check CHECK (reason IN (
    'puzzle_solved','match_completed','boss_raid_cleared',
    'cosmetic_purchase','subscription_grant','parent_gift',
    'mastery_bonus','mission_reward',
    'city_school_banner','city_knights_tour_cab','city_dashboard_trap_turbo'));

COMMIT;
