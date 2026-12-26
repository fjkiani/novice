# transit data provenance (zero-guessing record)

Every number in `transitData.ts` was GENERATED from raw audit payloads saved by the
Phase 5A audit stage. No runtime network calls — the game never touches Socrata/MTA.

| Block | Source payload (saved) | Notes |
|---|---|---|
| `STAIRS_PLACED` (9) | `sources/nyc_apis/pois/subway_stairs_corridor_i9wp-a4ja.json` (MTA Subway Entrances, data.ny.gov dataset i9wp-a4ja) | the 3 entry-allowed `entrance_type=Stair` rows nearest each spine anchor complex: W 4 St-Wash Sq, 14 St-Union Sq, 42 St-Bryant Pk/5 Av |
| `STAIRS_ALL` (286) | same payload | all corridor rows with `entry_allowed=YES` (entrance types incl. Stair/Elevator/Easement kept for exit snapping; 295 raw rows minus non-entry) |
| `N_TRAIN` | `sources/nyc_apis/mta/shapes_route_N.csv` (shape `N..S20R`, keyless static GTFS `gtfs_subway.zip`) + `stop_times_N_trip_BFA26GEN-N058-Saturday-00_001050_N..S20R.csv` | polyline sliced between real stations 49 St (stop_sequence 11) and Canal St (19); every station projects **0.0 m** off the shape; `realGapSec` = real GTFS arrival deltas (60-90 s), compressed in-game by `clampSeg()` |
| `BUS_M5` | `sources/nyc_apis/mta/gtfs_m_shapes_M5.csv` (shape `M050070`, NB via 6 Av, keyless `gtfs_m.zip` feed 20261009) + `bus_stops_M5_M104_corridor.csv` (direction 0) | clipped to corridor (lat <= 40.780); 20 real stops, max off-track 13.7 m, stop order = actual projection arc |
| `BUS_M104` | `sources/nyc_apis/mta/gtfs_m_shapes_M104.csv` (shape `M1040005`, SB via Broadway/7 Av) + same stop file (direction 1) | clipped lat <= 40.782; 14 real stops, max off-track 14.3 m |
| `TACTICS` (3) | novice repo `db/seed/traps_verified.json` — engine-verified traps, source string `"chess-coach data/traps.json (MIT (c) 2026)"` | `fen` = `punish_fen`, `solutionUci` = `punish_uci` verbatim (Scholar's Mate Qxf7#, Petrov Nc6+, Damiano Qh5+) |

Frame: local ENU meters centered on Bryant Park (40.7536, -73.9832) — the Phase 5A
SYNTHESIS-locked corridor frame. x = east, north = -z (the repo walker's "w" key
decreases z). y = 0 street; subway track at y = -8 (`SUBWAY_TRACK_Y`).
