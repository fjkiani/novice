# vehicleProps.json — provenance (ZERO-GUESS evidence)

Every coordinate in `vehicleProps.json` was computed in this task's notebook from
saved Phase 5A audit payloads in `/mnt/swarm-workspace/sources/nyc_apis/` (the game
never calls Socrata/MTA at runtime — this file IS the data). Frame: ENU meters,
origin Bryant Park (40.7536, -73.9832) per SYNTHESIS.md; x = east, z = south
(north = -z); `headingDeg` = compass degrees east of north; code converts with
`rotation.y = PI - heading`.

## 5 Av centerline (for cab parking)
1. Real M5 southbound stops named `5 AV/W 33..58 ST` (10 stops, exact lat/lon from
   `mta/bus_stops_M5_M104_corridor.csv`, MTA bzwk-3hb4 payload) → least-squares
   axis: bearing **29.0°** east of north (matches the real Manhattan avenue grid).
2. Cross-validation near spawn: the Washington Square Park polygon
   (`pois/parks_corridor_enfh-gkve.geojson`, signname "Washington Square Park",
   location "5 Ave, Waverly Pl., W. 4 St. and Macdougal St.") evaluated against the
   axis fit predicts the 5 Av Arch axis at lon -73.99656 at the park's north edge.
3. Road-center detection from the REAL footprints
   (`buildings/footprints_washington_sq.geojson`, 5zhs-2jue slice, 786 buildings):
   at 7 latitudes between the park and Union Sq the contiguous building-free span
   (shapely polygon rasterization, NOT bounding boxes) centers fit
   `x = -0.5244*z + 138.5` (ENU), bearing 27.7°, max residual 4.2 m — consistent
   with the stop-fit axis.
4. Cabs: west (southbound) curb = scan west from the fitted center until a real
   footprint is within 2 m, back off 3.2 m. Final building clearance at each cab:
   3.8–5.9 m (curb parking lane). Verified with shapely distance to the footprint
   union.

## Citi-Bikes
Parked beside two REAL `8 St-NYU R21` stair entrance coordinates from
`pois/subway_stairs_corridor_i9wp-a4ja.json` (295 saved corridor stairs):
(40.730657, -73.992747) and (40.730780, -73.992650), heading along the local
Broadway axis derived from the 8 St-NYU stair cluster centroids (22.2°).

## Traffic lights (real intersections)
Pole on the near-right curb corner of the southbound approach (stop lon − 5 m) at
three real M5 SB stop coordinates (`bus_stops_M5_M104_corridor.csv`):
- `5 AV/W 36 ST` — 40.749477, -73.983921 → ENU (-65.8, 458.97)
- `5 AV/W 44 ST` — 40.754870, -73.979966 → ENU (267.71, -141.38)
- `5 AV/W 52 ST` — 40.759924, -73.976306 → ENU (576.35, -703.98)
The stop NAMES are the real cross streets; the coordinates are the real bus stops
on those corners. Phase pattern TL={G:11,Y:2,AR:1} is midnight-grid (MIT).

## Attribution to ship in the corridor world credits
- Drive model / signals / chase-cam patterns: mikenevermiss/midnight-grid, MIT.
- Enter/exit state machine pattern: swift502/Sketchbook, MIT.
- Data: NYC Open Data — buildings 5zhs-2jue, stairs i9wp-a4ja, parks enfh-gkve;
  MTA bus stops/shapes bzwk-3hb4 (static, saved snapshot).
