-- 002_park_zone.sql — Phase 1.5 city hub seed: the walkable Washington Square
-- Park block. Fixed UUID so the web client (NEXT_PUBLIC_TURF_ZONE_ID) and the
-- Colyseus room (TURF_ZONE_ID) agree without a lookup.
INSERT INTO turf_zones (turf_zone_id, zone_name, zone_type, grid_x, grid_z, geometry)
VALUES ('00000000-0000-4000-8000-000000000001',
        'Washington Square Park', 'park', 2, 3,
        '{"osm_block": "washington-square-park", "bounds": [-18, 18, -18, 18]}')
ON CONFLICT (turf_zone_id) DO NOTHING;

-- Phase 4B: Bryant Park, the second 3D zone reached through the Washington
-- Square subway-stairs portal. The zone's TurfFlag polls this id every 5s;
-- without the row production deploys 404 on every poll (found by the e2e
-- zero-console-error gate). Same idempotent pattern as zone 1.
INSERT INTO turf_zones (turf_zone_id, zone_name, zone_type, grid_x, grid_z, geometry)
VALUES ('00000000-0000-4000-8000-000000000002',
        'Bryant Park', 'park', 1, 1,
        '{"osm_block": "bryant-park", "bounds": [-18, 18, -18, 18]}')
ON CONFLICT (turf_zone_id) DO NOTHING;
