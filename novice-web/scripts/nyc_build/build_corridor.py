#!/usr/bin/env python3
"""
build_corridor.py — Phase 5A corridor build (Novice "city" world).

Reads the SAVED NYC Open Data payloads (no network calls) that the Phase 5A
audit step live-verified and stored in sources/nyc_apis/, projects them to a
local ENU meter frame centered on Bryant Park, extrudes building footprints to
their real height_roof, quantizes the corridor into ~300 m chunks and writes
ONE merged indexed BufferGeometry per chunk (positions + normals + vertex
colors, base64) plus parks / spine / subway-stair POI layers and a manifest.

The game consumes ONLY the committed output (public/geodata/corridor/); it
never calls Socrata/MTA at runtime.

Data provenance (NYC Open Data, saved by the audit stage — see
/mnt/swarm-workspace/sources/nyc_apis/):
  - 5zhs-2jue  NYC Building Footprints (height_roof, FT) — buildings/*.geojson
  - enfh-gkve  NYC Parks properties        — pois/parks_corridor_enfh-gkve.geojson
  - i9wp-a4ja  MTA subway entrances/stairs — pois/subway_stairs_corridor_i9wp-a4ja.json
Credits must stay in the shipped manifest AND the /city About panel:
  "Building, park and subway-entrance geometry © NYC Open Data
   (5zhs-2jue, enfh-gkve, i9wp-a4ja), used as saved by the Novice audit stage."

Usage:
  python3 build_corridor.py \
    --sources /mnt/swarm-workspace/sources/nyc_apis \
    --out     ../public/geodata/corridor

Output contract (mirrored by lib/geo.ts in the client):
  manifest.json   anchor, meters-per-degree, chunk size, spawn, chunk table,
                  triangle counts, height-fallback count, attribution.
  chunk_<sx><cx>_<sz><cz>.json  one merged mesh per ~300 m chunk:
                  { id, cx, cz, aabb:[minX,minZ,maxX,maxZ], tris,
                    position:b64f32, normal:b64f32, color:b64f32, index:b64u32 }
  parks.json      all 4 saved park polygons flattened at y=0.05 (one mesh).
  spine.json      schematic avenue ribbon through the 4 real landmark points.
  pois_stairs.json real subway stairs/entrance anchors for the Transit system.

Frame convention (identical on client): x = east, z = SOUTH (north = -z, so
screen-up joystick = walk north, matching __noviceWalkerPos in e2e/walk.ts).
y = up from the local ground datum (ground_elevation deliberately NOT added —
the corridor datum is the local street plane at Bryant Park).
"""

import argparse
import base64
from earcut.earcut import earcut as _earcut
import collections
import datetime as dt
import hashlib
import json
import math
import os
import struct
import sys

# ---------------------------------------------------------------- constants
ANCHOR_LAT = 40.7536   # Bryant Park (locked by SYNTHESIS.md)
ANCHOR_LON = -73.9832
CHUNK_SIZE_M = 300.0
FT_TO_M = 1.0 / 3.28084
# "modest default" for null height_roof — audit found 0 nulls in the saved
# slices, so this path should stay at 0; every use is counted in the manifest.
DEFAULT_HEIGHT_M = 12.0

# Muted NYC-street palette (sRGB hex). Vertex colors are baked in linear space
# so three.js ColorManagement (r188, sRGB working space) renders them exactly.
PALETTE_SRGB = [
    "#b8a99a", "#a89f93", "#c2b6a5", "#9a8f82", "#b0766a", "#8f9aa5", "#c9c2b4",
]
WALL_SHADE = 0.88
ROOF_SHADE = 0.72

# The corridor spine: the four audit landmark points (CONVENTIONS.md), WSP ->
# Union Sq -> Bryant Park -> Central Park south. These are real payload
# landmarks; the ribbon between them is a schematic walk axis (no saved
# street-centerline dataset exists), 12 m wide, drawn at y=0.03.
SPINE_WGS84 = [
    (40.7308, -73.9973),  # Washington Square Park
    (40.7359, -73.9911),  # Union Square
    (40.7536, -73.9832),  # Bryant Park
    (40.7670, -73.9730),  # Central Park south
]
SPINE_HALF_WIDTH_M = 6.0

BUILDING_FILES = [
    "footprints_washington_sq.geojson",
    "footprints_union_sq.geojson",
    "footprints_bryant_park.geojson",
    "footprints_central_park_s.geojson",
]
PARKS_FILE = "parks_corridor_enfh-gkve.geojson"
STAIRS_FILE = "subway_stairs_corridor_i9wp-a4ja.json"

# Corridor bounds (generous, CONVENTIONS.md) — used to filter stair POIs.
CORRIDOR_LON = (-74.005, -73.960)
CORRIDOR_LAT = (40.725, 40.780)


# ---------------------------------------------------------------- projection
def meters_per_degree(lat0_deg: float) -> tuple[float, float]:
    """WGS84 meridian/quadiatanal scale at lat0 (standard series, sub-mm)."""
    lat = math.radians(lat0_deg)
    m_per_deg_lat = (
        111132.954
        - 559.822 * math.cos(2 * lat)
        + 1.175 * math.cos(4 * lat)
    )
    m_per_deg_lon = (
        math.pi / 180.0
        * 6378137.0
        * (0.995 + 0.003352 * math.cos(lat) ** 2)  # prime-vertical radius / R
    )
    return m_per_deg_lat, m_per_deg_lon


def make_projector(m_per_deg_lat: float, m_per_deg_lon: float):
    def to_enu(lat: float, lon: float) -> tuple[float, float]:
        x = (lon - ANCHOR_LON) * m_per_deg_lon          # east +
        z = -(lat - ANCHOR_LAT) * m_per_deg_lat         # north = -z
        return x, z
    return to_enu


# ---------------------------------------------------------------- color utils
def _srgb_to_linear(c: float) -> float:
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def hex_to_linear_rgb(hex_str: str) -> tuple[float, float, float]:
    h = hex_str.lstrip("#")
    r, g, b = (int(h[i : i + 2], 16) / 255.0 for i in (0, 2, 4))
    return (_srgb_to_linear(r), _srgb_to_linear(g), _srgb_to_linear(b))


PALETTE_LINEAR = [hex_to_linear_rgb(h) for h in PALETTE_SRGB]


def building_palette(bin_str: str) -> tuple[float, float, float]:
    """Stable muted color per building (hash of its BIN)."""
    digest = hashlib.sha1(bin_str.encode()).digest()
    return PALETTE_LINEAR[digest[0] % len(PALETTE_LINEAR)]


# ---------------------------------------------------------------- geometry
def each_polygon(geom: dict):
    """Yield [ring0, ring1, ...] (ring = [(x, z), ...]) per polygon."""
    if geom["type"] == "Polygon":
        yield [[(p[0], p[1]) for p in ring] for ring in geom["coordinates"]]
    elif geom["type"] == "MultiPolygon":
        for poly in geom["coordinates"]:
            yield [[(p[0], p[1]) for p in ring] for ring in poly]


def ring_signed_area(ring) -> float:
    s = 0.0
    for i in range(len(ring) - 1):
        x1, z1 = ring[i]
        x2, z2 = ring[i + 1]
        s += x1 * z2 - x2 * z1
    return s / 2.0


class MeshAccumulator:
    """Indexed triangle soup -> one merged BufferGeometry payload."""

    def __init__(self):
        self.pos: list[float] = []
        self.nrm: list[float] = []
        self.col: list[float] = []
        self.idx: list[int] = []

    def add_vert(self, x, y, z, nx, ny, nz, rgb):
        self.pos += [x, y, z]
        self.nrm += [nx, ny, nz]
        self.col += [rgb[0], rgb[1], rgb[2]]
        return len(self.pos) // 3 - 1

    def add_tri(self, a, b, c):
        self.idx += [a, b, c]

    def add_quad(self, x1, z1, x2, z2, y0, y1, rgb):
        """Vertical wall quad along edge (x1,z1)-(x2,z2) from y0 to y1."""
        # outward normal of a CCW ring edge (x2-x1, z2-z1) is (dz, -dx)... we
        # compute per-edge and flip toward the ring's outside below.
        ex, ez = x2 - x1, z2 - z1
        length = math.hypot(ex, ez)
        if length < 1e-6:
            return
        nx, nz = ez / length, -ex / length
        a = self.add_vert(x1, y0, z1, nx, 0, nz, rgb)
        b = self.add_vert(x2, y0, z2, nx, 0, nz, rgb)
        c = self.add_vert(x2, y1, z2, nx, 0, nz, rgb)
        d = self.add_vert(x1, y1, z1, nx, 0, nz, rgb)
        self.add_tri(a, b, c)
        self.add_tri(a, c, d)

    def add_wall_ring(self, ring_enu, y0, y1, rgb, flip: bool):
        n = len(ring_enu)
        for i in range(n - 1):
            x1, z1 = ring_enu[i]
            x2, z2 = ring_enu[i + 1]
            if flip:
                x1, z1, x2, z2 = x2, z2, x1, z1
            self.add_quad(x1, z1, x2, z2, y0, y1, rgb)

    def stats(self):
        return {
            "vertices": len(self.pos) // 3,
            "triangles": len(self.idx) // 3,
        }


def b64_f32(vals: list[float]) -> str:
    return base64.b64encode(struct.pack(f"<{len(vals)}f", *vals)).decode()


def b64_u32(vals: list[int]) -> str:
    return base64.b64encode(struct.pack(f"<{len(vals)}I", *vals)).decode()


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    here = os.path.dirname(os.path.abspath(__file__))
    ap.add_argument("--sources", default=os.path.join(here, "..", "..", "..", "sources", "nyc_apis"))
    ap.add_argument("--out", default=os.path.join(here, "..", "..", "public", "geodata", "corridor"))
    ap.add_argument("--chunk-size", type=float, default=CHUNK_SIZE_M)
    args = ap.parse_args()

    src = os.path.abspath(args.sources)
    out = os.path.abspath(args.out)
    buildings_dir = os.path.join(src, "buildings")
    pois_dir = os.path.join(src, "pois")
    os.makedirs(out, exist_ok=True)
    for stale in os.listdir(out):
        if stale.endswith(".json"):
            os.remove(os.path.join(out, stale))

    m_per_deg_lat, m_per_deg_lon = meters_per_degree(ANCHOR_LAT)
    to_enu = make_projector(m_per_deg_lat, m_per_deg_lon)
    chunk_size = args.chunk_size

    def chunk_id(cx: int, cz: int) -> str:
        return f"chunk_{'p' if cx >= 0 else 'm'}{abs(cx)}_{'p' if cz >= 0 else 'm'}{abs(cz)}"

    # ------------------------------------------------ buildings -> chunks
    chunks: dict[tuple[int, int], MeshAccumulator] = collections.defaultdict(MeshAccumulator)
    chunk_tris: dict[tuple[int, int], int] = collections.defaultdict(int)
    # per-building footprint AABBs per chunk: [x0, z0, x1, z1] (collision for
    # the Vehicles system — ChunkCollisionAPI.queryFootprints/pointBlocked).
    chunk_boxes: dict[tuple[int, int], list[list[float]]] = collections.defaultdict(list)
    total_buildings = 0
    height_fallbacks = 0
    skipped_features = 0
    per_file_counts = {}

    for fname in BUILDING_FILES:
        path = os.path.join(buildings_dir, fname)
        with open(path, "r", encoding="utf-8") as fh:
            fc = json.load(fh)
        feats = fc.get("features", [])
        per_file_counts[fname] = len(feats)
        for feat in feats:
            props = feat.get("properties") or {}
            geom = feat.get("geometry")
            if not geom:
                skipped_features += 1
                continue
            # height_roosh is a STRING in the Socrata export — parse to float.
            raw_h = props.get("height_roof")
            try:
                h_ft = float(raw_h) if raw_h not in (None, "", "null") else None
            except (TypeError, ValueError):
                h_ft = None
            if h_ft is None or h_ft <= 0:
                h_m = DEFAULT_HEIGHT_M
                height_fallbacks += 1
            else:
                h_m = h_ft * FT_TO_M
            bin_key = str(props.get("bin") or props.get("doitt_id") or f"feat{total_buildings}")
            rgb = building_palette(bin_key)
            wall_rgb = tuple(c * WALL_SHADE for c in rgb)
            roof_rgb = tuple(c * ROOF_SHADE for c in rgb)
            total_buildings += 1

            for rings in each_polygon(geom):
                # project rings; drop degenerate (<4 pts) outer rings
                rings_enu = [[to_enu(lat_pt[1], lat_pt[0]) for lat_pt in ring] for ring in rings]
                # ring order: rings_enu[0] outer (closed), rest holes
                if len(rings_enu[0]) < 4:
                    continue
                outer = rings_enu[0]
                cx0 = sum(p[0] for p in outer) / len(outer)
                cz0 = sum(p[1] for p in outer) / len(outer)
                key = (math.floor(cx0 / chunk_size), math.floor(cz0 / chunk_size))
                acc = chunks[key]
                chunk_boxes[key].append([
                    min(p[0] for p in outer), min(p[1] for p in outer),
                    max(p[0] for p in outer), max(p[1] for p in outer),
                ])

                # walls for outer ring AND hole rings (courtyard walls visible)
                outer_ccw = ring_signed_area(outer) > 0
                acc.add_wall_ring(outer, 0.0, h_m, wall_rgb, flip=not outer_ccw)
                for hole in rings_enu[1:]:
                    if len(hole) >= 4:
                        hole_ccw = ring_signed_area(hole) > 0
                        acc.add_wall_ring(hole, 0.0, h_m, wall_rgb, flip=hole_ccw)

                # roof cap: earcut over outer + holes (x, z plane)
                flat = []
                hole_idx = []
                for ring in rings_enu:
                    if len(ring) < 4:
                        continue
                    if flat:
                        hole_idx.append(len(flat) // 2)
                    for x, z in ring:
                        flat += [x, z]
                if len(flat) >= 6:
                    tris = _earcut(flat, hole_idx or None, 2)
                    verts = {}
                    for ti in range(0, len(tris) - 2, 3):
                        for vi in (tris[ti], tris[ti + 1], tris[ti + 2]):
                            if vi not in verts:
                                x, z = flat[2 * vi], flat[2 * vi + 1]
                                verts[vi] = acc.add_vert(x, h_m, z, 0, 1, 0, roof_rgb)
                        acc.add_tri(verts[tris[ti]], verts[tris[ti + 1]], verts[tris[ti + 2]])

    # ------------------------------------------------ write chunk files
    manifest_chunks = []
    total_tris = 0
    for (cx, cz), acc in sorted(chunks.items()):
        st = acc.stats()
        if st["triangles"] == 0:
            continue
        total_tris += st["triangles"]
        xs = acc.pos[0::3]
        zs = acc.pos[2::3]
        aabb = [min(xs), min(zs), max(xs), max(zs)]
        cid = chunk_id(cx, cz)
        payload = {
            "id": cid,
            "cx": cx,
            "cz": cz,
            "aabb": [round(v, 2) for v in aabb],
            "tris": st["triangles"],
            "position": b64_f32(acc.pos),
            "normal": b64_f32(acc.nrm),
            "color": b64_f32(acc.col),
            "index": b64_u32(acc.idx),
            # per-building footprint AABBs [x0, z0, x1, z1] — real collision data
            "boxes": [[round(v, 2) for v in b] for b in chunk_boxes.get((cx, cz), [])],
        }
        with open(os.path.join(out, f"{cid}.json"), "w", encoding="utf-8") as fh:
            json.dump(payload, fh, separators=(",", ":"))
        manifest_chunks.append({
            "id": cid,
            "cx": cx,
            "cz": cz,
            "aabb": payload["aabb"],
            "tris": st["triangles"],
            "file": f"{cid}.json",
        })

    # ------------------------------------------------ parks (one merged layer)
    parks_acc = MeshAccumulator()
    park_names = []
    with open(os.path.join(pois_dir, PARKS_FILE), "r", encoding="utf-8") as fh:
        parks_fc = json.load(fh)
    for feat in parks_fc["features"]:
        props = feat.get("properties") or {}
        name = str(props.get("name") or props.get("location") or "park")[:48]
        park_names.append(name)
        rgb = hex_to_linear_rgb("#6f9a4e")
        for rings in each_polygon(feat["geometry"]):
            rings_enu = [[to_enu(p[1], p[0]) for p in ring] for ring in rings]
            if len(rings_enu[0]) < 4:
                continue
            outer = rings_enu[0]
            flat, hole_idx = [], []
            for ri, ring in enumerate(rings_enu):
                if len(ring) < 4:
                    continue
                if flat:
                    hole_idx.append(len(flat) // 2)
                for x, z in ring:
                    flat += [x, z]
            if len(flat) < 6:
                continue
            verts = {}
            tris = _earcut(flat, hole_idx or None, 2)
            for ti in range(0, len(tris) - 2, 3):
                for vi in (tris[ti], tris[ti + 1], tris[ti + 2]):
                    if vi not in verts:
                        x, z = flat[2 * vi], flat[2 * vi + 1]
                        verts[vi] = parks_acc.add_vert(x, 0.05, z, 0, 1, 0, rgb)
                parks_acc.add_tri(verts[tris[ti]], verts[tris[ti + 1]], verts[tris[ti + 2]])
    parks_payload = {
        "id": "parks",
        "tris": parks_acc.stats()["triangles"],
        "position": b64_f32(parks_acc.pos),
        "normal": b64_f32(parks_acc.nrm),
        "color": b64_f32(parks_acc.col),
        "index": b64_u32(parks_acc.idx),
    }
    with open(os.path.join(out, "parks.json"), "w", encoding="utf-8") as fh:
        json.dump(parks_payload, fh, separators=(",", ":"))

    # ------------------------------------------------ avenue spine ribbon
    spine_acc = MeshAccumulator()
    spine_rgb = hex_to_linear_rgb("#8a8578")
    pts_enu = [to_enu(lat, lon) for lat, lon in SPINE_WGS84]
    left, right = [], []
    for i in range(len(pts_enu) - 1):
        x1, z1 = pts_enu[i]
        x2, z2 = pts_enu[i + 1]
        dx, dz = x2 - x1, z2 - z1
        length = math.hypot(dx, dz)
        nx, nz = dz / length, -dx / length
        left.append((x1 + nx * SPINE_HALF_WIDTH_M, z1 + nz * SPINE_HALF_WIDTH_M))
        right.append((x1 - nx * SPINE_HALF_WIDTH_M, z1 - nz * SPINE_HALF_WIDTH_M))
    left.append(pts_enu[-1])
    right.append(pts_enu[-1])
    for i in range(len(pts_enu) - 1):
        la, lb = left[i], left[i + 1]
        ra, rb = right[i], right[i + 1]
        a = spine_acc.add_vert(la[0], 0.03, la[1], 0, 1, 0, spine_rgb)
        b = spine_acc.add_vert(ra[0], 0.03, ra[1], 0, 1, 0, spine_rgb)
        c = spine_acc.add_vert(rb[0], 0.03, rb[1], 0, 1, 0, spine_rgb)
        d = spine_acc.add_vert(lb[0], 0.03, lb[1], 0, 1, 0, spine_rgb)
        spine_acc.add_tri(a, b, c)
        spine_acc.add_tri(a, c, d)
    spine_payload = {
        "id": "spine",
        "tris": spine_acc.stats()["triangles"],
        "position": b64_f32(spine_acc.pos),
        "normal": b64_f32(spine_acc.nrm),
        "color": b64_f32(spine_acc.col),
        "index": b64_u32(spine_acc.idx),
    }
    with open(os.path.join(out, "spine.json"), "w", encoding="utf-8") as fh:
        json.dump(spine_payload, fh, separators=(",", ":"))

    # ------------------------------------------------ subway stair POIs
    with open(os.path.join(pois_dir, STAIRS_FILE), "r", encoding="utf-8") as fh:
        stairs = json.load(fh)
    stairs_out = []
    for s in stairs:
        try:
            lat = float(s["entrance_latitude"])
            lon = float(s["entrance_longitude"])
        except (KeyError, TypeError, ValueError):
            continue
        if not (CORRIDOR_LAT[0] <= lat <= CORRIDOR_LAT[1] and CORRIDOR_LON[0] <= lon <= CORRIDOR_LON[1]):
            continue
        x, z = to_enu(lat, lon)
        stairs_out.append({
            "x": round(x, 2),
            "z": round(z, 2),
            "stop_name": s.get("stop_name"),
            "gtfs_stop_id": s.get("gtfs_stop_id"),
            "entrance_type": s.get("entrance_type"),
            "daytime_routes": s.get("daytime_routes"),
        })

    def _station_centroid(stop_name_substr: str):
        pts = [to_enu(float(s["entrance_latitude"]), float(s["entrance_longitude"]))
               for s in stairs if stop_name_substr.lower() in (s.get("stop_name") or "").lower()]
        if not pts:
            return None
        return [round(sum(p[0] for p in pts) / len(pts), 2), round(sum(p[1] for p in pts) / len(pts), 2)]

    with open(os.path.join(out, "pois_stairs.json"), "w", encoding="utf-8") as fh:
        json.dump({"stairs": stairs_out}, fh, separators=(",", ":"))

    # ------------------------------------------------ spawn (WSP centroid)
    wsp = None
    for feat in parks_fc["features"]:
        props = feat.get("properties") or {}
        if "Waverly" in str(props.get("location", "")):
            ring = feat["geometry"]["coordinates"][0][0] if feat["geometry"]["type"] == "MultiPolygon" else feat["geometry"]["coordinates"][0]
            xs = [to_enu(p[1], p[0])[0] for p in ring]
            zs = [to_enu(p[1], p[0])[1] for p in ring]
            wsp = (sum(xs) / len(xs), sum(zs) / len(zs))
            break
    spawn = {"x": round(wsp[0], 2), "z": round(wsp[1], 2), "heading": math.pi} if wsp else {
        "x": round(pts_enu[0][0], 2), "z": round(pts_enu[0][1], 2), "heading": math.pi,
    }

    # ------------------------------------------------ manifest
    manifest = {
        "version": 1,
        "generatedAtUtc": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
        "anchor": {"lat": ANCHOR_LAT, "lon": ANCHOR_LON, "name": "Bryant Park"},
        "mPerDegLat": round(m_per_deg_lat, 6),
        "mPerDegLon": round(m_per_deg_lon, 6),
        "chunkSizeM": chunk_size,
        "axes": {"x": "east+", "z": "south+ (north = -z)", "y": "up from local street datum"},
        "spawn": spawn,
        "stats": {
            "buildings": total_buildings,
            "heightRoofFallbacks": height_fallbacks,
            "skippedFeatures": skipped_features,
            "chunks": len(manifest_chunks),
            "triangles": total_tris,
            "parkTriangles": parks_payload["tris"],
            "spineTriangles": spine_payload["tris"],
            "stairs": len(stairs_out),
            "perFileFeatures": per_file_counts,
        },
        "stationAnchors": {
            "washington_sq": _station_centroid("W 4 St"),
            "union_sq": _station_centroid("Union Sq"),
            "bryant_park": _station_centroid("Bryant Pk"),
        },
        "parksFile": "parks.json",
        "spineFile": "spine.json",
        "stairsFile": "pois_stairs.json",
        "sources": {
            "buildings": "NYC Open Data 5zhs-2jue (NYC Building Footprints incl. height_roof, FT)",
            "parks": "NYC Open Data enfh-gkve (NYC Parks properties)",
            "stairs": "NYC Open Data i9wp-a4ja (MTA subway entrances; data.ny.gov host)",
        },
        "attribution": (
            "Building, park and subway-entrance geometry © NYC Open Data "
            "(5zhs-2jue, enfh-gkve, i9wp-a4ja), saved by the Novice audit stage; "
            "the game reads only these committed files."
        ),
        "chunks": manifest_chunks,
    }
    with open(os.path.join(out, "manifest.json"), "w", encoding="utf-8") as fh:
        json.dump(manifest, fh, separators=(",", ":"))

    # ------------------------------------------------ summary to stdout
    print(json.dumps({
        "out": out,
        "files": len(os.listdir(out)),
        "buildings": total_buildings,
        "height_fallbacks": height_fallbacks,
        "chunks": len(manifest_chunks),
        "total_triangles": total_tris,
        "park_triangles": parks_payload["tris"],
        "spine_triangles": spine_payload["tris"],
        "stairs_pois": len(stairs_out),
        "spawn": spawn,
        "station_anchors": manifest["stationAnchors"],
    }, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
