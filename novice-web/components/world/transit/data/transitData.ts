/**
 * data/transitData.ts — BAKED real NYC transit geometry for the TransitSystem.
 *
 * GENERATED (not hand-written) from saved audit payloads; provenance per block:
 *  - stairsPlaced/stairsAll: sources/nyc_apis/pois/subway_stairs_corridor_i9wp-a4ja.json
 *      (MTA Subway Entrances i9wp-a4ja, data.ny.gov, 295 corridor rows; entry_allowed=YES,
 *      entrance_type=Stair kept for stairsAll). stairsPlaced = 9 stairs, the 3 nearest each
 *      spine anchor complex (W 4 St-Wash Sq, 14 St-Union Sq, 42 St-Bryant Pk/5 Av).
 *  - nTrain: sources/nyc_apis/mta/shapes_route_N.csv (shape N..S20R) sliced between the
 *      real GTFS stations 49 St .. Canal St of
 *      stop_times_N_trip_BFA26GEN-N058-Saturday-00_001050_N..S20R.csv (90 s inter-station
 *      is the real headway the game compresses). Every station projects 0.0 m off-shape.
 *  - buses.M5 / buses.M104: sources/nyc_apis/mta/gtfs_m_shapes_{M5,M104}.csv (real GTFS-M
 *      shapes M050070 NB-via-6-Av, M1040005 SB-via-Broadway/7-Av) clipped to the corridor
 *      (lat <= 40.782) + real stops from bus_stops_M5_M104_corridor.csv, ordered by their
 *      actual projection arc along the shape (max off-track 14.3 m).
 *  - tactics: novice repo db/seed/traps_verified.json (engine-verified traps,
 *      "chess-coach data/traps.json (MIT (c) 2026)"), punish_fen/punish_uci verbatim.
 *
 * NO RUNTIME NETWORK CALLS — the game never touches Socrata/MTA; this file is the data.
 *
 * FRAME (must match the corridor world): local ENU meters centered on Bryant Park
 * (40.7536, -73.9832) per Phase 5A SYNTHESIS. x = east, north = -z (matches the repo
 * walker where the "w" key decreases z). y=0 is street level; subway track y = -8.
 *
 * RE-PROJECTED 2026-12-26 by scripts/nyc_build/reproject_5a.py (parent
 * integration): the original bake used a naive equirectangular lon scale
 * (~84236 m/deg) instead of the corridor-locked meridian series
 * (110977.019 m/deg). Exact anisotropic rescale kx=1.317503 kz=0.998689; arc
 * tables, station/stop s-values and offTrackM recomputed in-frame.
 * Validated: all 9 STAIRS_PLACED match pois_stairs.json within 0.5 m.
 */

export interface StairEntry { station: string; routes: string; x: number; z: number; gtfsStopId?: string }
export interface TrainStation { name: string; s: number; x: number; z: number; realGapSec: number | null }
export interface BusStop { name: string; s: number; x: number; z: number; offTrackM: number }
export interface BusRoute {
  shapeId: string; directionId: string;
  pts: [number, number][]; arc: number[];
  stops: BusStop[];
}
export interface Tactic { id: string; name: string; fen: string; solutionUci: string; solutionSan: string; source: string }


export const TRANSIT_FRAME = "ENU meters centered on Bryant Park (40.7536, -73.9832); x = east, north = -z (matches repo walker where 'w' decreases z)." as const;

export const SUBWAY_TRACK_Y = -8;


/** 9 placed stairs (3 nearest each spine anchor), real i9wp-a4ja coordinates in ENU meters. */

export const STAIRS_PLACED: StairEntry[] = [
  { station: "W 4 St-Wash Sq", routes: "A C E B D F M", x: -1891.14, z: 2276.78, gtfsStopId: "A32; D20" },
  { station: "W 4 St-Wash Sq", routes: "A C E B D F M", x: -1993.66, z: 2497.42, gtfsStopId: "A32; D20" },
  { station: "W 4 St-Wash Sq", routes: "A C E B D F M", x: -2041.81, z: 2498.89, gtfsStopId: "A32; D20" },
  { station: "14 St-Union Sq", routes: "4 5 6 L N Q R W", x: -772.61, z: 2123.98, gtfsStopId: "635" },
  { station: "14 St-Union Sq", routes: "4 5 6 L N Q R W", x: -790.24, z: 2116.42, gtfsStopId: "635" },
  { station: "14 St-Union Sq", routes: "4 5 6 L N Q R W", x: -720.83, z: 2148.11, gtfsStopId: "635" },
  { station: "42 St-Bryant Pk/5 Av", routes: "7 B D F M", x: -75.14, z: -110.62, gtfsStopId: "D16" },
  { station: "42 St-Bryant Pk/5 Av", routes: "7 B D F M", x: -170.25, z: 10.52, gtfsStopId: "D16" },
  { station: "42 St-Bryant Pk/5 Av", routes: "7 B D F M", x: -182.51, z: 22.71, gtfsStopId: "D16" }
];


/** All 286 entry-allowed corridor stairs (exit snapping only — not rendered). */

export const STAIRS_ALL: StairEntry[] = [
  { station: "Spring St", routes: "C E", x: -2350.14, z: 3105.95 },
  { station: "Spring St", routes: "C E", x: -2311.98, z: 3041.86 },
  { station: "Broadway-Lafayette St/Bleecker St", routes: "6 B D F M", x: -1482.85, z: 3152.98 },
  { station: "Broadway-Lafayette St/Bleecker St", routes: "6 B D F M", x: -1396.62, z: 3173.15 },
  { station: "Broadway-Lafayette St/Bleecker St", routes: "6 B D F M", x: -1378.03, z: 3136.61 },
  { station: "Broadway-Lafayette St/Bleecker St", routes: "6 B D F M", x: -1288.69, z: 3070.44 },
  { station: "Broadway-Lafayette St/Bleecker St", routes: "6 B D F M", x: -1281.25, z: 3059.85 },
  { station: "Broadway-Lafayette St/Bleecker St", routes: "6 B D F M", x: -1264.26, z: 3096.14 },
  { station: "Broadway-Lafayette St/Bleecker St", routes: "6 B D F M", x: -1235.99, z: 3091.97 },
  { station: "Broadway-Lafayette St/Bleecker St", routes: "6 B D F M", x: -1231.62, z: 3081.62 },
  { station: "Lexington Av/63 St", routes: "M Q", x: 2015.19, z: -1166.16 },
  { station: "Lexington Av/63 St", routes: "M Q", x: 2072.67, z: -1173.49 },
  { station: "77 St", routes: "6", x: 2551.42, z: -2233.2 },
  { station: "77 St", routes: "6", x: 2558.82, z: -2246.96 },
  { station: "77 St", routes: "6", x: 2570.03, z: -2225.49 },
  { station: "68 St-Hunter College", routes: "6", x: 2111.62, z: -1597.91 },
  { station: "68 St-Hunter College", routes: "6", x: 2139.81, z: -1586.01 },
  { station: "Lexington Av/59 St", routes: "4 5 6 N R W", x: 1644.09, z: -980.22 },
  { station: "Lexington Av/59 St", routes: "4 5 6 N R W", x: 1691.27, z: -1026.57 },
  { station: "Lexington Av/59 St", routes: "4 5 6 N R W", x: 1734.35, z: -1028.03 },
  { station: "Lexington Av/59 St", routes: "4 5 6 N R W", x: 1869.1, z: -942.89 },
  { station: "Lexington Av/59 St", routes: "4 5 6 N R W", x: 1893.19, z: -975.53 },
  { station: "Lexington Av/59 St", routes: "4 5 6 N R W", x: 1895.7, z: -932.08 },
  { station: "Lexington Av/59 St", routes: "4 5 6 N R W", x: 1918.96, z: -964.12 },
  { station: "5 Av/59 St", routes: "N R W", x: 941.59, z: -1287.83 },
  { station: "5 Av/59 St", routes: "N R W", x: 967.4, z: -1278.13 },
  { station: "5 Av/59 St", routes: "N R W", x: 1190.4, z: -1305.96 },
  { station: "5 Av/59 St", routes: "N R W", x: 1193.37, z: -1239.81 },
  { station: "5 Av/59 St", routes: "N R W", x: 1209.53, z: -1233.01 },
  { station: "5 Av/59 St", routes: "N R W", x: 1220.79, z: -1246.65 },
  { station: "57 St-7 Av", routes: "N Q R W", x: 212.25, z: -1185.77 },
  { station: "57 St-7 Av", routes: "N Q R W", x: 223.16, z: -1199.05 },
  { station: "57 St-7 Av", routes: "N Q R W", x: 265.83, z: -1162.76 },
  { station: "57 St-7 Av", routes: "N Q R W", x: 280.48, z: -1174.62 },
  { station: "57 St-7 Av", routes: "N Q R W", x: 315.67, z: -1306.73 },
  { station: "57 St-7 Av", routes: "N Q R W", x: 349.96, z: -1297.16 },
  { station: "57 St-7 Av", routes: "N Q R W", x: 352.46, z: -1354.41 },
  { station: "57 St-7 Av", routes: "N Q R W", x: 379.9, z: -1336.35 },
  { station: "72 St", routes: "C B", x: 667.9, z: -2370.77 },
  { station: "72 St", routes: "C B", x: 766.08, z: -2511.25 },
  { station: "72 St", routes: "C B", x: 801.7, z: -2538.09 },
  { station: "59 St-Columbus Circle", routes: "1 A C B D", x: 69.76, z: -1459.41 },
  { station: "59 St-Columbus Circle", routes: "1 A C B D", x: 113.85, z: -1532.09 },
  { station: "59 St-Columbus Circle", routes: "1 A C B D", x: 156.3, z: -1680.18 },
  { station: "59 St-Columbus Circle", routes: "1 A C B D", x: 224.98, z: -1674.44 },
  { station: "50 St", routes: "C E", x: -419.36, z: -906.33 },
  { station: "50 St", routes: "C E", x: -402.29, z: -899.19 },
  { station: "50 St", routes: "C E", x: -303.32, z: -947.26 },
  { station: "50 St", routes: "C E", x: -294.3, z: -961.47 },
  { station: "50 St", routes: "C E", x: -247.8, z: -1034.37 },
  { station: "Lexington Av/63 St", routes: "M Q", x: 1847.43, z: -1236.9 },
  { station: "57 St", routes: "M", x: 579.58, z: -1097.76 },
  { station: "57 St", routes: "M", x: 607.37, z: -1086.02 },
  { station: "57 St", routes: "M", x: 607.82, z: -1137.88 },
  { station: "57 St", routes: "M", x: 639.34, z: -1179.67 },
  { station: "57 St", routes: "M", x: 649.44, z: -1144.14 },
  { station: "57 St", routes: "M", x: 657.64, z: -1156.11 },
  { station: "57 St", routes: "M", x: 674.36, z: -1227.64 },
  { station: "57 St", routes: "M", x: 701.98, z: -1216.71 },
  { station: "7 Av", routes: "E B D", x: 59.02, z: -1066.84 },
  { station: "7 Av", routes: "E B D", x: 69.5, z: -1081.93 },
  { station: "7 Av", routes: "E B D", x: 164.49, z: -1022.49 },
  { station: "7 Av", routes: "E B D", x: 174.25, z: -1038.28 },
  { station: "66 St-Lincoln Center", routes: "1", x: 85.12, z: -2246.41 },
  { station: "66 St-Lincoln Center", routes: "1", x: 85.35, z: -2225.58 },
  { station: "66 St-Lincoln Center", routes: "1", x: 130.95, z: -2231.65 },
  { station: "66 St-Lincoln Center", routes: "1", x: 131.17, z: -2207.42 },
  { station: "66 St-Lincoln Center", routes: "1", x: 76.61, z: -2111.99 },
  { station: "59 St-Columbus Circle", routes: "1 A C B D", x: 99.13, z: -1748.76 },
  { station: "59 St-Columbus Circle", routes: "1 A C B D", x: 99.13, z: -1739.82 },
  { station: "59 St-Columbus Circle", routes: "1 A C B D", x: 120.2, z: -1691.02 },
  { station: "59 St-Columbus Circle", routes: "1 A C B D", x: 195.45, z: -1561.84 },
  { station: "59 St-Columbus Circle", routes: "1 A C B D", x: 218.6, z: -1560.28 },
  { station: "59 St-Columbus Circle", routes: "1 A C B D", x: 120.75, z: -1663.76 },
  { station: "50 St", routes: "1", x: -68.98, z: -852.47 },
  { station: "50 St", routes: "1", x: -62.2, z: -862.19 },
  { station: "50 St", routes: "1", x: -51.4, z: -857.85 },
  { station: "Lexington Av/59 St", routes: "4 5 6 N R W", x: 1703.49, z: -1042.31 },
  { station: "14 St-Union Sq", routes: "4 5 6 L N Q R W", x: -876.69, z: 2034.87 },
  { station: "14 St-Union Sq", routes: "4 5 6 L N Q R W", x: -824.81, z: 1920.13 },
  { station: "14 St-Union Sq", routes: "4 5 6 L N Q R W", x: -802.9, z: 1893.46 },
  { station: "14 St-Union Sq", routes: "4 5 6 L N Q R W", x: -784.05, z: 2030.97 },
  { station: "28 St", routes: "R W", x: -649.33, z: 898.5 },
  { station: "28 St", routes: "R W", x: -633.1, z: 923.91 },
  { station: "28 St", routes: "R W", x: -597.04, z: 920.46 },
  { station: "28 St", routes: "R W", x: -592.89, z: 940.85 },
  { station: "23 St", routes: "R W", x: -718.57, z: 1371.79 },
  { station: "23 St", routes: "R W", x: -691.49, z: 1296.79 },
  { station: "23 St", routes: "R W", x: -667.75, z: 1438.86 },
  { station: "23 St", routes: "R W", x: -652.88, z: 1390.33 },
  { station: "23 St", routes: "R W", x: -643.01, z: 1334.87 },
  { station: "23 St", routes: "R W", x: -638.78, z: 1383.45 },
  { station: "23 St", routes: "R W", x: -628.38, z: 1358.2 },
  { station: "8 St-NYU", routes: "R W", x: -1116.65, z: 2645.42 },
  { station: "8 St-NYU", routes: "R W", x: -1091.89, z: 2654.96 },
  { station: "8 St-NYU", routes: "R W", x: -1059.47, z: 2547.86 },
  { station: "8 St-NYU", routes: "R W", x: -1048.69, z: 2534.17 },
  { station: "8 St-NYU", routes: "R W", x: -1042.95, z: 2554.76 },
  { station: "8 St-NYU", routes: "R W", x: -1033.21, z: 2540.23 },
  { station: "8 St-NYU", routes: "R W", x: -1012.53, z: 2564.39 },
  { station: "8 St-NYU", routes: "R W", x: -999.96, z: 2554.0 },
  { station: "14 St/8 Av", routes: "A C E L", x: -2178.66, z: 1538.7 },
  { station: "14 St/8 Av", routes: "A C E L", x: -2128.43, z: 1559.7 },
  { station: "14 St/6 Av", routes: "1 2 3 L F M", x: -1501.31, z: 1818.79 },
  { station: "14 St/6 Av", routes: "1 2 3 L F M", x: -1482.31, z: 1827.13 },
  { station: "14 St-Union Sq", routes: "4 5 6 L N Q R W", x: -900.75, z: 2077.53 },
  { station: "14 St-Union Sq", routes: "4 5 6 L N Q R W", x: -864.62, z: 2092.72 },
  { station: "3 Av", routes: "L", x: -429.08, z: 2270.78 },
  { station: "3 Av", routes: "L", x: -416.67, z: 2255.09 },
  { station: "3 Av", routes: "L", x: -380.4, z: 2292.01 },
  { station: "3 Av", routes: "L", x: -367.54, z: 2275.17 },
  { station: "1 Av", routes: "L", x: 63.16, z: 2499.75 },
  { station: "1 Av", routes: "L", x: 72.63, z: 2486.46 },
  { station: "1 Av", routes: "L", x: 116.85, z: 2454.84 },
  { station: "1 Av", routes: "L", x: 121.03, z: 2464.72 },
  { station: "1 Av", routes: "L", x: 298.6, z: 2557.11 },
  { station: "1 Av", routes: "L", x: 267.3, z: 2542.87 },
  { station: "1 Av", routes: "L", x: 280.09, z: 2571.04 },
  { station: "1 Av", routes: "L", x: 291.23, z: 2575.61 },
  { station: "23 St", routes: "C E", x: -1726.11, z: 925.62 },
  { station: "23 St", routes: "C E", x: -1717.08, z: 896.67 },
  { station: "23 St", routes: "C E", x: -1686.9, z: 941.76 },
  { station: "23 St", routes: "C E", x: -1657.88, z: 922.86 },
  { station: "23 St", routes: "C E", x: -1618.68, z: 777.43 },
  { station: "23 St", routes: "C E", x: -1607.6, z: 763.32 },
  { station: "23 St", routes: "C E", x: -1578.76, z: 794.17 },
  { station: "23 St", routes: "C E", x: -1568.18, z: 779.95 },
  { station: "23 St", routes: "C E", x: -1552.86, z: 786.49 },
  { station: "14 St/8 Av", routes: "A C E L", x: -2161.55, z: 1514.18 },
  { station: "14 St/8 Av", routes: "A C E L", x: -2111.09, z: 1535.32 },
  { station: "14 St/8 Av", routes: "A C E L", x: -2110.03, z: 1442.2 },
  { station: "14 St/8 Av", routes: "A C E L", x: -2060.27, z: 1463.3 },
  { station: "14 St/8 Av", routes: "A C E L", x: -2057.85, z: 1371.59 },
  { station: "14 St/8 Av", routes: "A C E L", x: -2016.87, z: 1407.42 },
  { station: "14 St/8 Av", routes: "A C E L", x: -2006.62, z: 1392.7 },
  { station: "W 4 St-Wash Sq", routes: "A C E B D F M", x: -2041.81, z: 2498.89 },
  { station: "W 4 St-Wash Sq", routes: "A C E B D F M", x: -1993.66, z: 2497.42 },
  { station: "W 4 St-Wash Sq", routes: "A C E B D F M", x: -1891.14, z: 2276.78 },
  { station: "23 St", routes: "F M", x: -1113.45, z: 1178.43 },
  { station: "23 St", routes: "F M", x: -1101.13, z: 1162.38 },
  { station: "23 St", routes: "F M", x: -1092.09, z: 1187.38 },
  { station: "23 St", routes: "F M", x: -1080.29, z: 1170.83 },
  { station: "23 St", routes: "F M", x: -1051.59, z: 1204.25 },
  { station: "23 St", routes: "F M", x: -1041.43, z: 1187.48 },
  { station: "23 St", routes: "F M", x: -1028.27, z: 1214.15 },
  { station: "23 St", routes: "F M", x: -1016.81, z: 1197.54 },
  { station: "14 St/6 Av", routes: "1 2 3 L F M", x: -1553.38, z: 1796.79 },
  { station: "14 St/6 Av", routes: "1 2 3 L F M", x: -1541.65, z: 1780.79 },
  { station: "14 St/6 Av", routes: "1 2 3 L F M", x: -1538.79, z: 1802.92 },
  { station: "14 St/6 Av", routes: "1 2 3 L F M", x: -1527.25, z: 1786.26 },
  { station: "14 St/6 Av", routes: "1 2 3 L F M", x: -1467.15, z: 1811.8 },
  { station: "14 St/6 Av", routes: "1 2 3 L F M", x: -1432.64, z: 1653.77 },
  { station: "14 St/6 Av", routes: "1 2 3 L F M", x: -1421.98, z: 1639.53 },
  { station: "14 St/6 Av", routes: "1 2 3 L F M", x: -1394.89, z: 1669.5 },
  { station: "14 St/6 Av", routes: "1 2 3 L F M", x: -1382.59, z: 1656.34 },
  { station: "28 St", routes: "1", x: -1153.22, z: 704.11 },
  { station: "28 St", routes: "1", x: -1142.6, z: 690.32 },
  { station: "28 St", routes: "1", x: -1112.2, z: 721.83 },
  { station: "28 St", routes: "1", x: -1103.38, z: 706.76 },
  { station: "23 St", routes: "1", x: -1410.99, z: 1065.35 },
  { station: "23 St", routes: "1", x: -1402.13, z: 1029.96 },
  { station: "23 St", routes: "1", x: -1379.7, z: 1080.08 },
  { station: "23 St", routes: "1", x: -1345.49, z: 1053.43 },
  { station: "18 St", routes: "1", x: -1652.82, z: 1390.85 },
  { station: "18 St", routes: "1", x: -1643.73, z: 1376.5 },
  { station: "18 St", routes: "1", x: -1612.07, z: 1408.11 },
  { station: "18 St", routes: "1", x: -1599.0, z: 1395.41 },
  { station: "14 St/6 Av", routes: "1 2 3 L F M", x: -1958.73, z: 1798.72 },
  { station: "14 St/6 Av", routes: "1 2 3 L F M", x: -1907.05, z: 1820.83 },
  { station: "14 St/6 Av", routes: "1 2 3 L F M", x: -1865.32, z: 1670.95 },
  { station: "14 St/6 Av", routes: "1 2 3 L F M", x: -1831.51, z: 1643.28 },
  { station: "14 St/6 Av", routes: "1 2 3 L F M", x: -1829.2, z: 1697.31 },
  { station: "14 St/6 Av", routes: "1 2 3 L F M", x: -1796.4, z: 1667.77 },
  { station: "Christopher St-Stonewall", routes: "1", x: -2217.53, z: 2231.04 },
  { station: "Christopher St-Stonewall", routes: "1", x: -2213.73, z: 2217.37 },
  { station: "Christopher St-Stonewall", routes: "1", x: -2207.17, z: 2237.33 },
  { station: "Christopher St-Stonewall", routes: "1", x: -2196.16, z: 2214.64 },
  { station: "Christopher St-Stonewall", routes: "1", x: -2172.04, z: 2241.66 },
  { station: "33 St", routes: "6", x: 62.34, z: 858.4 },
  { station: "33 St", routes: "6", x: 72.81, z: 876.22 },
  { station: "33 St", routes: "6", x: 106.26, z: 888.88 },
  { station: "33 St", routes: "6", x: 109.35, z: 788.24 },
  { station: "33 St", routes: "6", x: 123.29, z: 883.6 },
  { station: "33 St", routes: "6", x: 147.02, z: 770.97 },
  { station: "33 St", routes: "6", x: 172.92, z: 815.55 },
  { station: "33 St", routes: "6", x: 186.7, z: 778.56 },
  { station: "33 St", routes: "6", x: 187.97, z: 821.42 },
  { station: "28 St", routes: "6", x: -83.53, z: 1153.73 },
  { station: "28 St", routes: "6", x: -75.53, z: 1142.32 },
  { station: "28 St", routes: "6", x: -68.52, z: 1160.13 },
  { station: "28 St", routes: "6", x: -59.71, z: 1148.58 },
  { station: "23 St-Baruch College", routes: "6", x: -429.73, z: 1543.26 },
  { station: "23 St-Baruch College", routes: "6", x: -395.99, z: 1481.7 },
  { station: "23 St-Baruch College", routes: "6", x: -385.0, z: 1506.35 },
  { station: "23 St-Baruch College", routes: "6", x: -370.85, z: 1567.78 },
  { station: "23 St-Baruch College", routes: "6", x: -348.04, z: 1512.66 },
  { station: "23 St-Baruch College", routes: "6", x: -331.97, z: 1513.19 },
  { station: "23 St-Baruch College", routes: "6", x: -307.49, z: 1496.55 },
  { station: "23 St-Baruch College", routes: "6", x: -398.23, z: 1581.65 },
  { station: "14 St-Union Sq", routes: "4 5 6 L N Q R W", x: -790.24, z: 2116.42 },
  { station: "14 St-Union Sq", routes: "4 5 6 L N Q R W", x: -772.61, z: 2123.98 },
  { station: "14 St-Union Sq", routes: "4 5 6 L N Q R W", x: -720.83, z: 2148.11 },
  { station: "14 St-Union Sq", routes: "4 5 6 L N Q R W", x: -702.9, z: 2153.97 },
  { station: "Astor Pl", routes: "6", x: -915.82, z: 2618.69 },
  { station: "Astor Pl", routes: "6", x: -845.98, z: 2607.14 },
  { station: "49 St", routes: "N R W", x: -166.08, z: -647.52 },
  { station: "49 St", routes: "N R W", x: -80.41, z: -763.95 },
  { station: "49 St", routes: "N R W", x: -38.0, z: -747.61 },
  { station: "Times Sq-42 St/Port Authority Bus Terminal", routes: "1 2 3 7 A C E N Q R W S", x: -434.39, z: -101.96 },
  { station: "Times Sq-42 St/Port Authority Bus Terminal", routes: "1 2 3 7 A C E N Q R W S", x: -429.26, z: -80.83 },
  { station: "Times Sq-42 St/Port Authority Bus Terminal", routes: "1 2 3 7 A C E N Q R W S", x: -390.53, z: -65.14 },
  { station: "Times Sq-42 St/Port Authority Bus Terminal", routes: "1 2 3 7 A C E N Q R W S", x: -381.46, z: -79.24 },
  { station: "34 St-Herald Sq", routes: "B D F M N Q R W", x: -566.28, z: 570.76 },
  { station: "34 St-Herald Sq", routes: "B D F M N Q R W", x: -535.66, z: 587.74 },
  { station: "34 St-Herald Sq", routes: "B D F M N Q R W", x: -488.93, z: 446.16 },
  { station: "34 St-Herald Sq", routes: "B D F M N Q R W", x: -477.59, z: 407.24 },
  { station: "34 St-Herald Sq", routes: "B D F M N Q R W", x: -588.57, z: 560.53 },
  { station: "Times Sq-42 St/Port Authority Bus Terminal", routes: "1 2 3 7 A C E N Q R W S", x: -856.67, z: -279.3 },
  { station: "Times Sq-42 St/Port Authority Bus Terminal", routes: "1 2 3 7 A C E N Q R W S", x: -816.92, z: -245.02 },
  { station: "Times Sq-42 St/Port Authority Bus Terminal", routes: "1 2 3 7 A C E N Q R W S", x: -756.23, z: -430.21 },
  { station: "Times Sq-42 St/Port Authority Bus Terminal", routes: "1 2 3 7 A C E N Q R W S", x: -706.88, z: -482.55 },
  { station: "Times Sq-42 St/Port Authority Bus Terminal", routes: "1 2 3 7 A C E N Q R W S", x: -607.69, z: -531.48 },
  { station: "Times Sq-42 St/Port Authority Bus Terminal", routes: "1 2 3 7 A C E N Q R W S", x: -645.42, z: -565.81 },
  { station: "34 St-Penn Station", routes: "A C E", x: -1229.1, z: 205.49 },
  { station: "34 St-Penn Station", routes: "A C E", x: -1224.88, z: 230.85 },
  { station: "34 St-Penn Station", routes: "A C E", x: -1189.48, z: 257.52 },
  { station: "34 St-Penn Station", routes: "A C E", x: -1183.41, z: 153.3 },
  { station: "34 St-Penn Station", routes: "A C E", x: -1165.2, z: 128.56 },
  { station: "34 St-Penn Station", routes: "A C E", x: -1143.87, z: 241.37 },
  { station: "34 St-Penn Station", routes: "A C E", x: -1126.0, z: 74.03 },
  { station: "34 St-Penn Station", routes: "A C E", x: -1117.16, z: 59.11 },
  { station: "34 St-Penn Station", routes: "A C E", x: -1111.58, z: 182.4 },
  { station: "34 St-Penn Station", routes: "A C E", x: -1101.91, z: 65.48 },
  { station: "34 St-Penn Station", routes: "A C E", x: -1096.49, z: 157.62 },
  { station: "34 St-Penn Station", routes: "A C E", x: -1069.71, z: 97.69 },
  { station: "34 St-Penn Station", routes: "A C E", x: -1061.01, z: 82.45 },
  { station: "34 St-Penn Station", routes: "A C E", x: -1045.73, z: 88.59 },
  { station: "47-50 Sts-Rockefeller Ctr", routes: "B D F M", x: 120.93, z: -491.4 },
  { station: "47-50 Sts-Rockefeller Ctr", routes: "B D F M", x: 156.08, z: -468.07 },
  { station: "47-50 Sts-Rockefeller Ctr", routes: "B D F M", x: 176.11, z: -475.32 },
  { station: "47-50 Sts-Rockefeller Ctr", routes: "B D F M", x: 184.83, z: -486.25 },
  { station: "47-50 Sts-Rockefeller Ctr", routes: "B D F M", x: 228.61, z: -541.92 },
  { station: "47-50 Sts-Rockefeller Ctr", routes: "B D F M", x: 236.11, z: -557.54 },
  { station: "42 St-Bryant Pk/5 Av", routes: "7 B D F M", x: -182.51, z: 22.71 },
  { station: "42 St-Bryant Pk/5 Av", routes: "7 B D F M", x: -170.25, z: 10.52 },
  { station: "42 St-Bryant Pk/5 Av", routes: "7 B D F M", x: -109.84, z: -161.14 },
  { station: "42 St-Bryant Pk/5 Av", routes: "7 B D F M", x: -94.62, z: -181.25 },
  { station: "42 St-Bryant Pk/5 Av", routes: "7 B D F M", x: -75.14, z: -110.62 },
  { station: "42 St-Bryant Pk/5 Av", routes: "7 B D F M", x: -65.2, z: -157.98 },
  { station: "34 St-Herald Sq", routes: "B D F M N Q R W", x: -554.73, z: 417.74 },
  { station: "34 St-Herald Sq", routes: "B D F M N Q R W", x: -549.52, z: 389.18 },
  { station: "34 St-Herald Sq", routes: "B D F M N Q R W", x: -544.43, z: 300.94 },
  { station: "34 St-Herald Sq", routes: "B D F M N Q R W", x: -537.57, z: 321.98 },
  { station: "34 St-Herald Sq", routes: "B D F M N Q R W", x: -460.16, z: 325.93 },
  { station: "34 St-Herald Sq", routes: "B D F M N Q R W", x: -432.06, z: 366.55 },
  { station: "34 St-Herald Sq", routes: "B D F M N Q R W", x: -419.22, z: 353.72 },
  { station: "Lexington Av/51-53 Sts", routes: "6 E F", x: 1517.45, z: -471.22 },
  { station: "Lexington Av/51-53 Sts", routes: "6 E F", x: 1506.18, z: -449.39 },
  { station: "5 Av/53 St", routes: "E F", x: 854.97, z: -734.66 },
  { station: "5 Av/53 St", routes: "E F", x: 862.99, z: -747.6 },
  { station: "5 Av/53 St", routes: "E F", x: 1021.97, z: -661.74 },
  { station: "Times Sq-42 St/Port Authority Bus Terminal", routes: "1 2 3 7 A C E N Q R W S", x: -511.52, z: -113.1 },
  { station: "Times Sq-42 St/Port Authority Bus Terminal", routes: "1 2 3 7 A C E N Q R W S", x: -461.89, z: -183.01 },
  { station: "Times Sq-42 St/Port Authority Bus Terminal", routes: "1 2 3 7 A C E N Q R W S", x: -443.29, z: -175.39 },
  { station: "Times Sq-42 St/Port Authority Bus Terminal", routes: "1 2 3 7 A C E N Q R W S", x: -349.01, z: -220.78 },
  { station: "34 St-Penn Station", routes: "1 2 3", x: -853.15, z: 292.45 },
  { station: "34 St-Penn Station", routes: "1 2 3", x: -853.07, z: 363.44 },
  { station: "34 St-Penn Station", routes: "1 2 3", x: -838.2, z: 266.1 },
  { station: "34 St-Penn Station", routes: "1 2 3", x: -793.19, z: 285.72 },
  { station: "Lexington Av/51-53 Sts", routes: "6 E M", x: 1216.2, z: -398.67 },
  { station: "Lexington Av/51-53 Sts", routes: "6 E M", x: 1224.2, z: -413.16 },
  { station: "Lexington Av/51-53 Sts", routes: "6 E M", x: 1227.86, z: -393.84 },
  { station: "Lexington Av/51-53 Sts", routes: "6 E M", x: 1249.12, z: -411.72 },
  { station: "Lexington Av/51-53 Sts", routes: "6 E M", x: 1262.85, z: -378.46 },
  { station: "Lexington Av/51-53 Sts", routes: "6 E M", x: 1272.52, z: -392.97 },
  { station: "Lexington Av/51-53 Sts", routes: "6 E M", x: 1277.44, z: -372.66 },
  { station: "Lexington Av/51-53 Sts", routes: "6 E M", x: 1295.88, z: -383.49 },
  { station: "Grand Central-42 St", routes: "4 5 6 7 S", x: 805.75, z: 256.54 },
  { station: "Grand Central-42 St", routes: "4 5 6 7 S", x: 823.62, z: 263.78 },
  { station: "42 St-Bryant Pk/5 Av", routes: "7 B D F M", x: 6.09, z: -73.8 },
  { station: "42 St-Bryant Pk/5 Av", routes: "7 B D F M", x: 14.37, z: -70.77 },
  { station: "42 St-Bryant Pk/5 Av", routes: "7 B D F M", x: 189.89, z: 3.05 },
  { station: "Times Sq-42 St/Port Authority Bus Terminal", routes: "1 2 3 7 A C E N Q R W S", x: -354.32, z: -286.14 },
  { station: "Grand Central-42 St", routes: "4 5 6 7 S", x: 402.85, z: 57.95 },
  { station: "34 St-Hudson Yards", routes: "7", x: -1967.23, z: -151.16 },
  { station: "34 St - Hudson Yards", routes: "7", x: -1890.59, z: -240.53 }
];


/** Real N..S20R corridor slice 49 St -> Canal St (southbound), 138 shape points. */

export const N_TRAIN = {

  shapeId: "N..S20R", tripId: "BFA26GEN-N058-Saturday-00_001050_N..S20R",

  pts: [[-104.2,-699.72],[-232.83,-519.71],[-240.93,-507.82],[-249.03,-495.5],[-256.79,-482.96],[-264.34,-470.29],[-271.67,-457.3],[-278.77,-444.09],[-285.77,-430.53],[-292.42,-416.88],[-298.86,-403.0],[-305.08,-388.78],[-311.06,-374.35],[-316.95,-359.69],[-322.5,-344.81],[-327.82,-329.71],[-333.04,-314.27],[-394.41,-119.04],[-452.89,68.63],[-455.67,77.29],[-458.23,85.84],[-460.89,94.51],[-463.33,103.16],[-465.66,111.82],[-467.99,120.38],[-470.2,129.04],[-472.43,137.7],[-474.43,146.36],[-476.42,155.03],[-478.31,163.58],[-480.09,172.23],[-481.75,180.9],[-483.42,189.56],[-484.97,198.22],[-527.15,447.86],[-609.37,900.17],[-652.88,1132.48],[-653.77,1137.37],[-654.76,1142.25],[-655.66,1147.36],[-656.54,1152.58],[-657.32,1157.91],[-658.2,1163.24],[-658.98,1168.8],[-659.87,1174.35],[-660.65,1180.12],[-661.43,1186.0],[-662.08,1191.9],[-662.86,1198.0],[-663.64,1204.11],[-664.31,1210.43],[-664.97,1216.76],[-681.85,1365.57],[-694.17,1450.53],[-694.94,1455.97],[-695.72,1461.29],[-696.6,1466.73],[-697.49,1472.18],[-698.49,1477.62],[-699.49,1483.17],[-700.49,1488.62],[-701.6,1494.17],[-702.7,1499.72],[-703.93,1505.27],[-705.15,1510.83],[-706.48,1516.38],[-707.82,1522.04],[-709.15,1527.59],[-710.7,1533.37],[-758.75,1717.27],[-760.3,1722.93],[-761.64,1728.48],[-763.07,1734.03],[-764.42,1739.48],[-765.63,1744.92],[-766.96,1750.24],[-768.18,1755.47],[-769.51,1760.69],[-770.62,1765.9],[-771.85,1770.91],[-773.07,1775.9],[-774.18,1780.89],[-775.28,1785.79],[-776.29,1790.56],[-777.51,1795.33],[-817.68,1983.79],[-905.35,2388.66],[-906.35,2393.78],[-907.58,2398.77],[-909.01,2403.77],[-910.67,2408.66],[-912.45,2413.54],[-914.45,2418.43],[-916.67,2423.2],[-919.12,2427.98],[-921.66,2432.76],[-924.54,2437.42],[-927.55,2442.08],[-930.66,2446.75],[-934.1,2451.3],[-937.64,2455.86],[-941.42,2460.29],[-1046.4,2584.34],[-1609.38,3250.52],[-2023.0,3739.02],[-2028.99,3747.02],[-2033.99,3754.9],[-2037.98,3762.57],[-2041.09,3770.12],[-2043.2,3777.45],[-2044.42,3784.66],[-2044.53,3791.66],[-2043.75,3798.54],[-2042.09,3805.21],[-2039.43,3811.77],[-2035.77,3818.09],[-2031.1,3824.31],[-2025.56,3830.31],[-2019.01,3836.19],[-2011.56,3841.86],[-1915.47,3910.82],[-2011.56,3841.86],[-2019.01,3836.19],[-2025.56,3830.31],[-2031.1,3824.31],[-2035.77,3818.09],[-2039.43,3811.77],[-2042.09,3805.21],[-2043.75,3798.54],[-2044.53,3791.66],[-2044.42,3784.66],[-2043.2,3777.45],[-2041.09,3770.12],[-2037.98,3762.57],[-2033.99,3754.9],[-2028.99,3747.02],[-2023.0,3739.02],[-2061.39,3783.77]] as [number, number][],

  arc: [0.0,221.2,235.6,250.4,265.1,279.9,294.8,309.8,325.0,340.2,355.5,371.1,386.7,402.5,418.4,434.4,450.7,655.3,851.9,861.0,869.9,879.0,888.0,896.9,905.8,914.7,923.7,932.6,941.5,950.2,959.0,967.9,976.7,985.5,1238.7,1698.4,1934.7,1939.7,1944.7,1949.9,1955.2,1960.6,1966.0,1971.6,1977.2,1983.0,1989.0,1994.9,2001.0,2007.2,2013.6,2019.9,2169.7,2255.5,2261.0,2266.4,2271.9,2277.4,2283.0,2288.6,2294.1,2299.8,2305.5,2311.1,2316.8,2322.5,2328.4,2334.1,2340.1,2530.1,2536.0,2541.7,2547.4,2553.0,2558.6,2564.1,2569.5,2574.9,2580.2,2585.3,2590.5,2595.6,2600.6,2605.5,2610.4,2803.1,3217.4,3222.6,3227.7,3232.9,3238.1,3243.3,3248.6,3253.8,3259.2,3264.6,3270.1,3275.6,3281.2,3287.0,3292.7,3298.6,3461.1,4333.3,4973.4,4983.3,4992.7,5001.3,5009.5,5017.1,5024.4,5031.4,5038.4,5045.2,5052.3,5059.6,5067.4,5075.6,5084.4,5093.7,5212.0,5330.3,5339.6,5348.4,5356.6,5364.4,5371.7,5378.8,5385.6,5392.6,5399.6,5406.9,5414.5,5422.7,5431.3,5440.6,5450.6,5509.6],

  stations: [
    { name: "49 St", s: 0.0, x: -104.2, z: -699.72, realGapSec: null },
    { name: "Times Sq-42 St", s: 655.3, x: -394.41, z: -119.04, realGapSec: 90 },
    { name: "34 St-Herald Sq", s: 1238.7, x: -527.15, z: 447.86, realGapSec: 90 },
    { name: "28 St", s: 1698.4, x: -609.37, z: 900.17, realGapSec: 60 },
    { name: "23 St", s: 2169.7, x: -681.85, z: 1365.57, realGapSec: 60 },
    { name: "14 St-Union Sq", s: 2803.1, x: -817.68, z: 1983.79, realGapSec: 90 },
    { name: "8 St-NYU", s: 3461.1, x: -1046.4, z: 2584.34, realGapSec: 90 },
    { name: "Prince St", s: 4333.3, x: -1609.38, z: 3250.52, realGapSec: 90 },
    { name: "Canal St", s: 5509.6, x: -2061.39, z: 3783.77, realGapSec: 90 },
  ],

};


/** Real M5 corridor polyline (M050070, directionId 0). */

export const BUS_M5 = {

  shapeId: "M050070", directionId: "0",

  pts: [[-633.13,646.53],[-662.43,633.87],[-650.44,617.66],[-650.44,617.66],[-612.48,566.13],[-561.43,497.28],[-532.57,456.19],[-509.27,423.98],[-501.28,413.11],[-501.28,413.11],[-456.0,350.69],[-440.47,328.48],[-406.07,281.84],[-353.91,211.88],[-316.07,158.58],[-316.07,158.58],[-305.08,143.03],[-290.65,124.16],[-254.03,74.18],[-234.05,46.42],[-204.08,6.44],[-185.78,-18.77],[-185.78,-18.77],[-154.15,-62.41],[-99.77,-137.92],[-74.36,-171.57],[-74.36,-171.57],[-45.39,-210.1],[4.55,-281.18],[56.71,-351.14],[80.91,-385.11],[80.91,-385.11],[105.55,-419.99],[158.81,-491.06],[179.89,-518.82],[183.78,-524.26],[183.78,-524.26],[208.75,-559.91],[234.28,-595.45],[258.69,-628.76],[303.08,-689.5],[303.08,-689.5],[309.73,-698.72],[361.89,-768.68],[382.99,-797.55],[382.99,-797.55],[395.19,-814.21],[412.95,-838.64],[462.89,-907.49],[512.82,-976.35],[526.14,-994.12],[534.13,-1005.33],[534.13,-1005.33],[537.24,-1009.65],[564.98,-1047.42],[616.04,-1117.37],[669.3,-1190.67],[678.74,-1203.33],[678.74,-1203.33],[724.78,-1266.18],[753.65,-1303.94],[770.29,-1325.04],[779.17,-1337.25],[737.0,-1357.24],[701.49,-1372.79],[679.4,-1382.34],[679.4,-1382.34],[486.19,-1466.08],[459.56,-1477.17],[421.83,-1492.72],[396.52,-1503.39],[396.52,-1503.39],[215.74,-1579.01],[215.74,-1579.01],[196.55,-1587.12],[198.76,-1593.78],[199.87,-1600.44],[199.87,-1608.21],[199.87,-1612.65],[196.55,-1622.65],[192.11,-1628.2],[186.56,-1633.76],[183.23,-1637.09],[176.56,-1641.53],[161.03,-1647.08],[148.83,-1648.2],[141.05,-1660.41],[137.72,-1665.96],[134.4,-1677.07],[133.28,-1695.94],[132.4,-1767.57],[132.4,-1767.57],[132.17,-1787.0],[129.96,-1879.17],[129.96,-1929.15],[128.84,-1969.13],[128.84,-1976.89],[127.51,-2027.65],[127.51,-2027.65],[126.63,-2061.29],[125.52,-2114.59],[126.63,-2152.35],[122.19,-2246.75],[122.19,-2257.86],[122.74,-2295.39],[122.74,-2295.39],[123.29,-2334.48],[126.63,-2424.43],[129.96,-2513.26],[132.5,-2563.56],[132.5,-2563.56],[134.4,-2603.21],[134.4,-2606.55],[137.72,-2692.06],[138.84,-2727.59],[154.37,-2749.8],[173.24,-2775.34],[152.15,-2785.33],[129.96,-2795.33],[45.39,-2830.86],[45.39,-2830.86],[-141.93,-2909.71],[-190.77,-2930.81]] as [number, number][],

  arc: [0.0,31.9,52.1,52.1,116.1,201.8,252.0,291.8,305.3,305.3,382.4,409.5,467.4,554.7,620.0,620.0,639.1,662.8,724.8,759.0,809.0,840.1,840.1,894.0,987.1,1029.2,1029.2,1077.5,1164.3,1251.6,1293.3,1293.3,1336.0,1424.8,1459.7,1466.4,1466.4,1509.9,1553.6,1594.9,1670.2,1670.2,1681.5,1768.8,1804.6,1804.6,1825.2,1855.4,1940.5,2025.5,2047.7,2061.5,2061.5,2066.8,2113.7,2200.3,2290.9,2306.7,2306.7,2384.6,2432.1,2459.0,2474.1,2520.8,2559.5,2583.6,2583.6,2794.2,2823.0,2863.8,2891.3,2891.3,3087.3,3087.3,3108.1,3115.1,3121.9,3129.6,3134.1,3144.6,3151.7,3159.6,3164.3,3172.3,3188.8,3201.0,3215.5,3222.0,3233.6,3252.5,3324.1,3324.1,3343.6,3435.8,3485.7,3525.7,3533.5,3584.3,3584.3,3617.9,3671.2,3709.0,3803.5,3814.6,3852.1,3852.1,3891.2,3981.3,4070.2,4120.5,4120.5,4160.2,4163.5,4249.1,4284.7,4311.8,4343.5,4366.9,4391.2,4482.9,4482.9,4686.2,4739.4],

  stops: [
    { name: "W 31 ST/6 AV", s: 0.0, x: -631.35, z: 643.97, offTrackM: 3.1 },
    { name: "6 AV/W 31 ST", s: 53.6, x: -644.77, z: 619.99, offTrackM: 5.9 },
    { name: "6 AV/W 34 ST", s: 306.6, x: -495.96, z: 415.32, offTrackM: 5.6 },
    { name: "6 AV/W 38 ST", s: 622.2, x: -307.07, z: 162.25, offTrackM: 9.5 },
    { name: "6 AV/W 40 ST", s: 844.0, x: -170.01, z: -12.1, offTrackM: 16.7 },
    { name: "6 AV/W 42 ST", s: 1031.7, x: -65.03, z: -167.57, offTrackM: 9.9 },
    { name: "6 AV/W 45 ST", s: 1295.8, x: 91.22, z: -380.9, offTrackM: 10.9 },
    { name: "6 AV/W 47 ST", s: 1468.4, x: 192.21, z: -520.82, offTrackM: 8.9 },
    { name: "6 AV/W 50 ST", s: 1672.5, x: 312.84, z: -685.28, offTrackM: 10.4 },
    { name: "6 AV/W 51 ST", s: 1806.7, x: 391.75, z: -793.78, offTrackM: 9.3 },
    { name: "6 AV/W 54 ST", s: 2063.8, x: 543.68, z: -1001.33, offTrackM: 10.1 },
    { name: "6 AV/W 57 ST", s: 2309.0, x: 687.95, z: -1199.45, offTrackM: 9.7 },
    { name: "CENTRAL PARK SOUTH/6 AV", s: 2581.1, x: 685.94, z: -1391.22, offTrackM: 10.8 },
    { name: "CENTRAL PARK SOUTH/7 AV", s: 2889.3, x: 401.63, z: -1510.38, offTrackM: 8.4 },
    { name: "CENTRAL PARK SOUTH/COLUMBUS CIRCLE", s: 3086.6, x: 217.3, z: -1581.11, offTrackM: 2.5 },
    { name: "BROADWAY/W 61 ST", s: 3324.0, x: 146.15, z: -1767.57, offTrackM: 13.8 },
    { name: "BROADWAY/W 63 ST", s: 3584.2, x: 134.95, z: -2027.76, offTrackM: 7.4 },
    { name: "BROADWAY/W 66 ST", s: 3852.1, x: 130.18, z: -2295.28, offTrackM: 7.4 },
    { name: "BROADWAY/W 69 ST", s: 4120.6, x: 141.83, z: -2563.24, offTrackM: 9.3 },
    { name: "W 72 ST/BROADWAY", s: 4481.9, x: 48.17, z: -2834.75, offTrackM: 4.7 },
  ],

};


/** Real M104 corridor polyline (M1040005, directionId 1). */

export const BUS_M104 = {

  shapeId: "M1040005", directionId: "1",

  pts: [[232.05,-3146.24],[226.51,-3129.59],[219.63,-3109.82],[219.63,-3109.82],[198.76,-3049.64],[176.56,-2966.35],[170.91,-2946.35],[170.91,-2946.35],[153.27,-2884.16],[139.95,-2834.2],[129.96,-2795.33],[127.4,-2781.56],[127.4,-2781.56],[122.19,-2753.13],[118.85,-2730.93],[117.75,-2699.83],[113.31,-2654.3],[109.97,-2614.32],[108.87,-2593.22],[108.21,-2572.56],[108.21,-2572.56],[106.65,-2524.37],[102.21,-2435.53],[102.09,-2422.31],[102.09,-2422.31],[101.11,-2345.58],[99.99,-2306.71],[98.88,-2255.63],[99.77,-2186.0],[99.77,-2186.0],[99.99,-2162.35],[99.99,-2137.91],[101.11,-2113.49],[101.11,-2070.18],[103.65,-2003.22],[103.65,-2003.22],[104.43,-1980.23],[105.55,-1888.06],[108.87,-1797.0],[109.31,-1762.46],[109.31,-1762.46],[109.97,-1702.6],[109.97,-1637.09],[98.88,-1629.31],[91.12,-1620.43],[86.68,-1609.33],[84.45,-1599.33],[85.56,-1591.56],[88.89,-1583.78],[93.33,-1578.23],[97.77,-1573.78],[104.43,-1568.23],[104.43,-1568.23],[104.43,-1568.23],[114.41,-1563.8],[126.63,-1560.46],[139.95,-1559.35],[156.59,-1559.35],[173.24,-1562.69],[184.33,-1570.46],[192.11,-1579.34],[196.55,-1587.12],[254.03,-1563.02],[254.03,-1563.02],[421.83,-1492.72],[459.56,-1477.17],[448.45,-1458.3],[405.17,-1398.33],[362.45,-1339.81],[362.45,-1339.81],[350.8,-1323.93],[307.52,-1263.96],[296.43,-1248.41],[246.48,-1179.56],[227.94,-1153.14],[227.94,-1153.14],[196.55,-1108.49],[144.39,-1038.53],[101.32,-979.0],[101.32,-979.0],[94.44,-969.68],[68.92,-935.25],[46.72,-899.72],[-1.0,-830.87],[-41.07,-775.34],[-41.07,-775.34],[-53.16,-758.68],[-104.2,-692.06],[-155.25,-620.98],[-204.08,-551.03],[-254.03,-479.95],[-279.55,-447.75],[-294.98,-427.1],[-294.98,-427.1],[-306.19,-412.22],[-327.27,-383.34],[-357.24,-342.25],[-371.67,-322.27],[-411.61,-267.85],[-439.03,-230.1]] as [number, number][],

  arc: [0.0,17.5,38.5,38.5,102.2,188.4,209.2,209.2,273.8,325.5,365.6,379.6,379.6,408.6,431.0,462.1,507.9,548.0,569.1,589.8,589.8,638.0,726.9,740.2,740.2,816.9,855.8,906.9,976.5,976.5,1000.2,1024.6,1049.1,1092.4,1159.4,1159.4,1182.4,1274.6,1365.7,1400.2,1400.2,1460.1,1525.6,1539.1,1550.9,1562.9,1573.1,1581.0,1589.4,1596.6,1602.8,1611.5,1611.5,1611.5,1622.4,1635.1,1648.5,1665.1,1682.1,1695.6,1707.4,1716.4,1778.7,1778.7,1960.6,2001.5,2023.4,2097.3,2169.8,2169.8,2189.5,2263.4,2282.5,2367.6,2399.8,2399.8,2454.4,2541.7,2615.2,2615.2,2626.8,2669.6,2711.5,2795.3,2863.7,2863.7,2884.3,2968.3,3055.8,3141.1,3228.0,3269.0,3294.8,3294.8,3313.5,3349.2,3400.1,3424.7,3492.2,3538.9],

  stops: [
    { name: "BROADWAY/W 72 ST", s: 380.1, x: 120.41, z: -2782.34, offTrackM: 7.0 },
    { name: "BROADWAY/W 70 ST", s: 590.0, x: 99.43, z: -2572.67, offTrackM: 8.8 },
    { name: "BROADWAY/W 68 ST", s: 740.2, x: 86.89, z: -2422.43, offTrackM: 15.2 },
    { name: "BROADWAY/W 65 ST", s: 976.5, x: 88.11, z: -2185.89, offTrackM: 11.7 },
    { name: "BROADWAY/W 63 ST", s: 1159.3, x: 95.44, z: -2002.99, offTrackM: 8.2 },
    { name: "BROADWAY/W 61 ST", s: 1400.2, x: 96.99, z: -1762.35, offTrackM: 12.3 },
    { name: "COLUMBUS CIRCLE/8 AV", s: 1611.0, x: 101.54, z: -1565.57, offTrackM: 3.9 },
    { name: "CENTRAL PARK SOUTH/COLUMBUS CIRCLE", s: 1775.4, x: 245.37, z: -1551.02, offTrackM: 14.4 },
    { name: "7 AV/W 57 ST", s: 2174.0, x: 345.91, z: -1346.69, offTrackM: 17.4 },
    { name: "7 AV/W 55 ST", s: 2401.8, x: 219.85, z: -1156.46, offTrackM: 8.5 },
    { name: "7 AV/W 52 ST", s: 2618.0, x: 90.0, z: -983.79, offTrackM: 11.9 },
    { name: "7 AV/W 49 ST", s: 2865.0, x: -46.06, z: -777.46, offTrackM: 5.3 },
    { name: "7 AV/W 44 ST", s: 3296.8, x: -302.63, z: -430.42, offTrackM: 8.1 },
    { name: "7 AV/W 42 ST", s: 3538.9, x: -444.8, z: -232.53, offTrackM: 6.3 },
  ],

};


/** Turnstile tactics — engine-verified traps from the repo's db/seed/traps_verified.json. */

export const TACTICS: Tactic[] = [
  { id: "petrov-queen-trap", name: "Petrov Trap", fen: "rnbqkb1r/pppp1ppp/5n2/4N3/8/8/PPPPQPPP/RNB1KB1R w KQkq - 2 5", solutionUci: "e5c6", solutionSan: "Nc6+", source: "chess-coach data/traps.json (MIT (c) 2026)" },
  { id: "damiano-defense-trap", name: "Damiano Defense Trap", fen: "rnbqkbnr/pppp2pp/8/4p3/4P3/8/PPPP1PPP/RNBQKB1R w KQkq - 0 4", solutionUci: "d1h5", solutionSan: "Qh5+", source: "chess-coach data/traps.json (MIT (c) 2026)" },
  { id: "scholars-mate", name: "Scholar's Mate", fen: "r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4", solutionUci: "h5f7", solutionSan: "Qxf7#", source: "chess-coach data/traps.json (MIT (c) 2026)" }
];
