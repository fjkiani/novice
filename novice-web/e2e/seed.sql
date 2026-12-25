-- e2e/seed.sql — deterministic Phase 2 e2e fixtures (idempotent by fixed UUIDs).
-- host child + guardian (the "parent"), a friend child (kick-on-revoke demo),
-- a crew for the host child (turf flip), coins, whitelist, novice pass.
BEGIN;

INSERT INTO guardians (guardian_id, email, password_hash, display_name) VALUES
  ('11111111-1111-4111-8111-111111111111', 'e2e-parent@novice.test', 'x', 'E2E Parent'),
  ('22222222-2222-4222-8222-222222222222', 'e2e-other@novice.test', 'x', 'E2E Other Parent')
ON CONFLICT (guardian_id) DO NOTHING;

INSERT INTO child_profiles (child_id, guardian_id, display_name) VALUES
  ('aaaaaaa1-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'Ada'),
  ('aaaaaaa2-0000-4000-8000-000000000002', '22222222-2222-4222-8222-222222222222', 'Ben')
ON CONFLICT (child_id) DO NOTHING;

-- coins for Ada (enough for the crown + skins)
INSERT INTO coin_ledger (child_id, delta, reason, ref_type, ref_id)
SELECT 'aaaaaaa1-0000-4000-8000-000000000001', 2000, 'parent_gift', 'e2e-seed', NULL
WHERE NOT EXISTS (
  SELECT 1 FROM coin_ledger WHERE child_id = 'aaaaaaa1-0000-4000-8000-000000000001'
    AND ref_type = 'e2e-seed');

-- Ben approved as Ada's direct friend (kick-on-revoke demo)
INSERT INTO parent_whitelist_approvals
  (approving_guardian_id, approving_child_id, whitelisted_child_id, scope, status, decided_at)
VALUES
  ('11111111-1111-4111-8111-111111111111', 'aaaaaaa1-0000-4000-8000-000000000001',
   'aaaaaaa2-0000-4000-8000-000000000002', 'direct_friend', 'approved', now())
ON CONFLICT DO NOTHING;

-- Ada's crew (turf flip on boss win)
INSERT INTO crews (crew_id, crew_name, crew_type, created_by_guardian_id)
VALUES ('33333333-3333-4333-8333-333333333333', 'Park Pioneers', 'pod',
        '11111111-1111-4111-8111-111111111111')
ON CONFLICT (crew_id) DO NOTHING;
INSERT INTO crew_memberships (crew_id, member_type, child_id, member_role)
SELECT '33333333-3333-4333-8333-333333333333', 'child',
       'aaaaaaa1-0000-4000-8000-000000000001', 'owner'
WHERE NOT EXISTS (
  SELECT 1 FROM crew_memberships
  WHERE crew_id = '33333333-3333-4333-8333-333333333333'
    AND child_id = 'aaaaaaa1-0000-4000-8000-000000000001');

-- active Novice Pass
INSERT INTO novice_pass_subscriptions (guardian_id, child_id, plan, status, started_at, expires_at)
SELECT '11111111-1111-4111-8111-111111111111', 'aaaaaaa1-0000-4000-8000-000000000001',
       'monthly', 'active', now(), now() + interval '30 days'
WHERE NOT EXISTS (
  SELECT 1 FROM novice_pass_subscriptions
  WHERE child_id = 'aaaaaaa1-0000-4000-8000-000000000001' AND status = 'active');

-- some games + telemetry history so the digest has real rows
INSERT INTO games (child_id, room_id, pgn, result, opponent_kind)
SELECT 'aaaaaaa1-0000-4000-8000-000000000001', 'e2e-seed', '1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6 4. Qxf7#', 'win', 'boss_bot'
WHERE NOT EXISTS (SELECT 1 FROM games WHERE room_id = 'e2e-seed');

-- Luxury sink priced ABOVE the clean 2000-coin seed balance: proves the
-- insufficient-funds path (HTTP 402 from coin_ledger negative-balance CHECK,
-- rendered as inline feedback in /locker) from a clean ledger.
INSERT INTO inventory_items (item_key, display_name, category, rarity, asset_uri, price_coins, metadata)
VALUES
  ('avatar_dragon_throne', 'Dragon Throne', 'avatar_item', 'legendary', 'procedural://avatar/dragon_throne', 9999, '{"render":"crown"}'::jsonb)
ON CONFLICT (item_key) DO NOTHING;

-- Phase 4A: cached DRY_RUN USCF row for the e2e guardian (no API key in e2e;
-- /parent must show the honest BLOCKED_PENDING_USCHESS_API_KEY state)
INSERT INTO guardian_uscf_ratings (guardian_id, uscf_id, ratings, affiliate_name, source_status)
SELECT '11111111-1111-4111-8111-111111111111', '12345678',
       '[{"system":"Regular","rating":742,"thin_sample":true,"size":64,"label":"Official Supplement Rating"}]'::jsonb,
       'Prospect Park Chess Club', 'dry_run'
WHERE NOT EXISTS (SELECT 1 FROM guardian_uscf_ratings WHERE guardian_id = '11111111-1111-4111-8111-111111111111');

COMMIT;

-- Phase 4C trainer fixture (REAL missed fork, Stockfish-verified at depth 18):
-- white to move in r3kb1r/pp3ppp/2p5/3N4/8/8/PPP2PPP/R3K2R; the d5 knight is
-- attacked by c6 (the opponent's threat, c6d5). Best is Nc7+ (d5c7, +391 cp),
-- forking the king on e8 and the rook on a8. Ada retreated 1.Nf4?! (-17 cp):
-- she saw the threat and missed the fork (cp loss 408). Replaces the 4B
-- Scholar's fixture, whose stored mistake (Qxe5) was labelled missed_fork while
-- the real miss was Qxf7# — the source of the contradictory trainer state.
-- Ada's card serves THIS position (minted via POST /api/mastery/mint).
INSERT INTO games (game_id, child_id, room_id, pgn, result, opponent_kind)
SELECT '44444444-4444-4444-8444-444444444444', 'aaaaaaa1-0000-4000-8000-000000000001',
       'e2e-seed-4c', '[SetUp "1"] [FEN "r3kb1r/pp3ppp/2p5/3N4/8/8/PPP2PPP/R3K2R w KQkq - 0 1"] 1. Nf4 *',
       'draw', 'boss_bot'
WHERE NOT EXISTS (SELECT 1 FROM games WHERE game_id = '44444444-4444-4444-8444-444444444444');

INSERT INTO blunder_telemetry (telemetry_id, game_id, child_id, move_number, san_move,
                               fen_before, fen_after, centipawn_loss, motif)
SELECT '55555555-5555-5555-8555-555555555555', '44444444-4444-4444-8444-444444444444',
       'aaaaaaa1-0000-4000-8000-000000000001', 1, 'Nf4',
       'r3kb1r/pp3ppp/2p5/3N4/8/8/PPP2PPP/R3K2R w KQkq - 0 1',
       'r3kb1r/pp3ppp/2p5/8/5N2/8/PPP2PPP/R3K2R b KQkq - 1 1',
       408, 'missed_fork'
WHERE NOT EXISTS (SELECT 1 FROM blunder_telemetry WHERE telemetry_id = '55555555-5555-5555-8555-555555555555');

-- Bryant Park turf zone: the /zone/bryant-park TurfFlag polls this id every
-- 5s; without the row the turf API 404s twice and trips the zero-console-
-- error gate (test 20). Coordinates mirror 002_park_zone.sql's pattern.
INSERT INTO turf_zones (turf_zone_id, zone_name, zone_type, grid_x, grid_z, geometry)
VALUES ('00000000-0000-4000-8000-000000000002',
        'Bryant Park', 'park', 1, 1,
        '{"osm_block": "bryant-park", "bounds": [-18, 18, -18, 18]}')
ON CONFLICT (turf_zone_id) DO NOTHING;
