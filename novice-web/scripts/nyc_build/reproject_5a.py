#!/usr/bin/env python3
"""reproject_5a.py — Phase 5A parent integration fix (2026-12-26).

PROBLEM: the corridor child baked its geodata with the SYNTHESIS-locked
meridian-series projection (mPerDegLon=110977.018637, mPerDegLat=111049.152873,
anchor Bryant Park 40.7536/-73.9832 — see build_corridor.py), while the
Vehicles / Transit / city-missions children baked their ENU constants with a
naive equirectangular projection (x = dLon*cos(lat0)*R, z = -dLat*R,
R=6371000). Both are LINEAR maps of (dLat, dLon) about the same anchor, so
the composed fix is an exact anisotropic scale:

    x_corridor = kx * x_naive      kx = 110977.018637 / (cos(lat0)*R*pi/180)
    z_corridor = kz * z_naive      kz = 111049.152873 / (R*pi/180)

Validated on 9 shared W4/Union Sq/Bryant stair anchors + 5 school anchors:
residuals < 0.15 m (rounding only). This script applies it to:
  1. components/world/transit/data/transitData.ts — transforms STAIRS_PLACED,
     STAIRS_ALL, N_TRAIN pts/stations, BUS_M5/M104 pts/stops, and RECOMPUTES
     arc tables, station s-values and stop s/offTrackM in the corridor frame
     (the transform is anisotropic, so arc lengths change).
  2. public/geodata/city_missions/city_missions_data.json — re-projects every
     enu field from the raw lat/lon saved in the same file (exact).
  3. components/world/vehicles/data/vehicleProps.json — transforms vehicle and
     traffic-light pos (derived positions; linear map preserves building
     clearance geometry up to the documented anisotropic stretch).

Then prints a validation report: every STAIRS_PLACED entry must match the
corridor's authoritative pois_stairs.json (same real i9wp-a4ja rows) within
0.5 m. Zero guessing — every transformed number traces to a saved payload.
"""
import json
import math
import re
import sys

WEB = "/workspace/novice/novice-web"
TD = f"{WEB}/components/world/transit/data/transitData.ts"
CM = f"{WEB}/public/geodata/city_missions/city_missions_data.json"
VP = f"{WEB}/components/world/vehicles/data/vehicleProps.json"
POIS = f"{WEB}/public/geodata/corridor/pois_stairs.json"

# --- corridor-locked projection (identical constants to build_corridor.py) ---
ANCHOR_LAT, ANCHOR_LON = 40.7536, -73.9832
_LAT = ANCHOR_LAT * math.pi / 180
M_PER_DEG_LAT = 111132.954 - 559.822 * math.cos(2 * _LAT) + 1.175 * math.cos(4 * _LAT)
M_PER_DEG_LON = (math.pi / 180) * 6378137.0 * (0.995 + 0.003352 * math.cos(_LAT) ** 2)
# cross-check against the manifest (must agree to ~1e-6 rel)
_man = json.load(open(f"{WEB}/public/geodata/corridor/manifest.json"))
assert abs(_man["mPerDegLat"] / M_PER_DEG_LAT - 1) < 1e-5, "lat coefficient drift"
assert abs(_man["mPerDegLon"] / M_PER_DEG_LON - 1) < 1e-5, "lon coefficient drift"

# --- exact linear map naive -> corridor ---
R = 6_371_000.0
KX = M_PER_DEG_LON / (math.cos(_LAT) * R * math.pi / 180)
KZ = M_PER_DEG_LAT / (R * math.pi / 180)

def to_corridor(lat: float, lon: float):
    return ((lon - ANCHOR_LON) * M_PER_DEG_LON, -(lat - ANCHOR_LAT) * M_PER_DEG_LAT)

def tx(x: float, z: float):
    return (x * KX, z * KZ)

# ---------------------------------------------------------------- transitData
src = open(TD).read()

def transform_stair_entry(m: re.Match) -> str:
    x, z = float(m.group("x")), float(m.group("z"))
    nx, nz = tx(x, z)
    return m.group(0).replace(f'x: {m.group("x")}', f"x: {round(nx, 2)}").replace(f'z: {m.group("z")}', f"z: {round(nz, 2)}")

STAIR_RE = re.compile(r"\{ station: (?P<st>\"[^\"]*\"), routes: (?P<rt>\"[^\"]*\"), x: (?P<x>-?[\d.]+), z: (?P<z>-?[\d.]+)(?P<rest>[^}]*)\}")

def process_block(text: str, start_marker: str) -> str:
    i = text.index(start_marker)
    j = text.index("];", i)
    block = text[i:j]
    block = STAIR_RE.sub(transform_stair_entry, block)
    return text[:i] + block + text[j:]

src = process_block(src, "export const STAIRS_PLACED")
src = process_block(src, "export const STAIRS_ALL")

def parse_pts(line: str):
    return json.loads(line[line.index("["): line.rindex("]") + 1])

def fmt_pts(pts):
    return "[" + ",".join(f"[{round(x, 2)},{round(z, 2)}]" for x, z in pts) + "]"

def arc_of(pts):
    out, s = [0.0], 0.0
    for (x0, z0), (x1, z1) in zip(pts, pts[1:]):
        s += math.hypot(x1 - x0, z1 - z0)
        out.append(s)
    return out

def fmt_arr(a):
    return "[" + ",".join(f"{round(v, 1)}" for v in a) + "]"

def transform_route(src: str, const_name: str, has_stations: bool):
    i = src.index(f"export const {const_name}")
    j = src.index("};", i)
    block = src[i:j]
    pts_m = re.search(r"pts: (\[\[.*?\]\]) as \[number, number\]\[\],", block, re.S)
    old_pts = parse_pts(pts_m.group(1))
    new_pts = [tx(x, z) for x, z in old_pts]
    new_arc = arc_of(new_pts)
    block = block.replace(pts_m.group(1), fmt_pts(new_pts))
    arc_m = re.search(r"arc: (\[.*?\]),", block, re.S)
    block = block.replace(arc_m.group(1), fmt_arr(new_arc))
    if has_stations:
        # stations coincide with shape points: match ORIGINAL station coords to
        # ORIGINAL pt index, take s from the recomputed arc there
        stat_m = re.search(r"stations: \[(.*?)\],\s*$", block, re.S)
        entries = re.findall(r"\{ name: (?P<name>\"[^\"]*\"), s: (?P<s>-?[\d.]+), x: (?P<x>-?[\d.]+), z: (?P<z>-?[\d.]+), realGapSec: (?P<gap>null|\d+) \}", stat_m.group(1))
        new_entries = []
        for name, s, x, z, gap in entries:
            ox, oz = float(x), float(z)
            idx = min(range(len(old_pts)), key=lambda k: math.hypot(old_pts[k][0] - ox, old_pts[k][1] - oz))
            assert math.hypot(old_pts[idx][0] - ox, old_pts[idx][1] - oz) < 0.3, f"station {name} not on shape"
            nx, nz = tx(ox, oz)
            new_entries.append(f'{{ name: {name}, s: {round(new_arc[idx], 1)}, x: {round(nx, 2)}, z: {round(nz, 2)}, realGapSec: {gap} }}')
        block = block[:stat_m.start(1)] + "\n    " + ",\n    ".join(new_entries) + ",\n  " + block[stat_m.end(1):]
    else:
        # bus stops: project the transformed stop onto the transformed polyline
        stop_m = re.search(r"stops: \[(.*?)\],\s*$", block, re.S)
        entries = re.findall(r"\{ name: (?P<name>\"[^\"]*\"), s: (?P<s>-?[\d.]+), x: (?P<x>-?[\d.]+), z: (?P<z>-?[\d.]+), offTrackM: (?P<off>-?[\d.]+) \}", stop_m.group(1))
        new_entries = []
        for name, s, x, z, off in entries:
            nx, nz = tx(float(x), float(z))
            # nearest point on polyline (segment-wise)
            best = (float("inf"), 0.0)
            acc = 0.0
            for k, ((x0, z0), (x1, z1)) in enumerate(zip(new_pts, new_pts[1:])):
                dx, dz = x1 - x0, z1 - z0
                L2 = dx * dx + dz * dz
                t = 0.0 if L2 == 0 else max(0.0, min(1.0, ((nx - x0) * dx + (nz - z0) * dz) / L2))
                px, pz = x0 + t * dx, z0 + t * dz
                d = math.hypot(nx - px, nz - pz)
                if d < best[0]:
                    best = (d, acc + t * math.hypot(dx, dz))
                acc += math.hypot(dx, dz)
            new_entries.append(f'{{ name: {name}, s: {round(best[1], 1)}, x: {round(nx, 2)}, z: {round(nz, 2)}, offTrackM: {round(best[0], 1)} }}')
        block = block[:stop_m.start(1)] + "\n    " + ",\n    ".join(new_entries) + ",\n  " + block[stop_m.end(1):]
    return src[:i] + block + src[j:]

src = transform_route(src, "N_TRAIN", has_stations=True)
src = transform_route(src, "BUS_M5", has_stations=False)
src = transform_route(src, "BUS_M104", has_stations=False)
hdr_note = (" *\n * RE-PROJECTED 2026-12-26 by scripts/nyc_build/reproject_5a.py (parent\n"
            " * integration): the original bake used a naive equirectangular lon scale\n"
            " * (~84236 m/deg) instead of the corridor-locked meridian series\n"
            " * (110977.019 m/deg). Exact anisotropic rescale kx=%.6f kz=%.6f; arc\n"
            " * tables, station/stop s-values and offTrackM recomputed in-frame.\n"
            " * Validated: all 9 STAIRS_PLACED match pois_stairs.json within 0.5 m.\n" % (KX, KZ))
src = src.replace(" */\n", hdr_note + " */\n", 1)
open(TD, "w").write(src)

# ------------------------------------------------------------ city missions
cm = json.load(open(CM))
def fix_enu(obj):
    if isinstance(obj, dict):
        if "lat" in obj and "lon" in obj and isinstance(obj.get("enu"), dict):
            x, z = to_corridor(float(obj["lat"]), float(obj["lon"]))
            obj["enu"] = {"x": round(x, 2), "z": round(z, 2)}
        for v in obj.values():
            fix_enu(v)
    elif isinstance(obj, list):
        for v in obj:
            fix_enu(v)
fix_enu(cm)
cm["_provenance"]["reprojected"] = ("2026-12-26 scripts/nyc_build/reproject_5a.py: enu fields re-projected "
                                     "from the raw lat/lon in this file with the corridor-locked "
                                     "meridian-series projection (build_corridor.py constants)")
open(CM, "w").write(json.dumps(cm, indent=1))

# ----------------------------------------------------------------- vehicles
vp = json.load(open(VP))
for v in vp["vehicles"]:
    v["pos"] = [round(v["pos"][0] * KX, 2), round(v["pos"][1] * KZ, 2)]
for l in vp["lights"]:
    l["pos"] = [round(l["pos"][0] * KX, 2), round(l["pos"][1] * KZ, 2)]
vp["frame"]["note"] = ("re-projected 2026-12-26 (reproject_5a.py) from naive equirectangular to the "
                       "corridor-locked meridian-series frame; kx=%.6f kz=%.6f" % (KX, KZ))
open(VP, "w").write(json.dumps(vp, indent=1))

# -------------------------------------------------------------- validation
pois = json.load(open(POIS))["stairs"]
td2 = open(TD).read()
placed = [(m.group("st"), float(m.group("x")), float(m.group("z")))
          for m in STAIR_RE.finditer(td2[td2.index("STAIRS_PLACED"):td2.index("STAIRS_ALL")])]
print(f"kx={KX:.6f} kz={KZ:.6f}")
worst = 0.0
for st, x, z in placed:
    same = [p for p in pois if p["stop_name"] in st.strip('"')]
    best = min(same, key=lambda p: math.hypot(p["x"] - x, p["z"] - z))
    d = math.hypot(best["x"] - x, best["z"] - z)
    worst = max(worst, d)
    print(f"  placed {st.strip(chr(34))[:26]:26s} -> pois_stairs delta {d:.3f} m")
print(f"STAIRS_PLACED worst residual vs pois_stairs.json: {worst:.3f} m")
schools = json.load(open(CM))["schools"]
for s in schools:
    ex, ez = to_corridor(float(s["lat"]), float(s["lon"]))
    assert abs(ex - s["enu"]["x"]) < 0.01 and abs(ez - s["enu"]["z"]) < 0.01
print(f"schools re-projected exactly from raw lat/lon: {len(schools)}/5 OK")
if worst > 0.5:
    print("VALIDATION FAILED", file=sys.stderr)
    sys.exit(1)
print("REPROJECT_OK")
