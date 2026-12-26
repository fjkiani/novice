"""city_missions.py — Schools-child city missions (Phase 5A, /city corridor).

Real endpoints over the novice_test DB (psycopg v3, repo db.py patterns):

  GET  /api/city/schools                      public list (no PII, no secret)
  POST /api/city/schools/{school_id}/claim    X-Internal-Secret gated, idempotent
                                              banner claim + one-time coin payout
  GET  /api/city/missions                     X-Internal-Secret gated, per-child
                                              city mission statuses for the hub
  POST /api/city/missions/complete            X-Internal-Secret gated; server
                                              RE-VERIFIES the kid's moves with
                                              python-chess against the shipped
                                              puzzle/trap data before any coins

Every school row comes from NYC Open Data wg9x-4ke6 (seeded by
db/sql/008_city_missions.sql). Puzzles/traps are read from the SAME shipped
file the client renders (novice-web/public/geodata/city_missions/
city_missions_data.json) so client and server can never diverge. Zero
runtime calls to Socrata/MTA.
"""
from __future__ import annotations

import json
import os
import uuid
from datetime import datetime, timedelta, timezone

import chess
from fastapi import APIRouter, Depends, HTTPException, Request
from psycopg.types.json import Jsonb
from pydantic import BaseModel, Field

import db

router = APIRouter()

INTERNAL_SECRET = os.environ.get("INTERNAL_SECRET", "dev-internal-secret")

SCHOOL_BANNER_COINS = 25
KNIGHT_CAB_COINS = 20
TRAP_TURBO_COINS = 40
CAB_BOOST_SECONDS = 60
MISSION_KEYS = ("knights_tour_cab", "dashboard_trap_turbo")

# Single source of truth shared with the browser (missionData.ts). Same
# relative-read pattern as missions.py's TRAPS_SEED.
def _city_data_path() -> str:
    env = os.environ.get("CITY_MISSIONS_DATA")
    if env:
        return env
    here = os.path.dirname(__file__)
    candidates = (
        os.path.join(here, "..", "..", "novice-web", "public",
                     "geodata", "city_missions", "city_missions_data.json"),
        "/novice-web/public/geodata/city_missions/city_missions_data.json",
        "/app/novice-web/public/geodata/city_missions/city_missions_data.json",
    )
    for path in candidates:
        if os.path.exists(path):
            return path
    return candidates[0]


CITY_DATA_PATH = _city_data_path()


def _guard(request: Request) -> None:
    """Mirror of main.py's internal_guard (local copy: importing main would be
    a router cycle). Missing or wrong secret -> 403 BEFORE body validation."""
    if request.headers.get("x-internal-secret") != INTERNAL_SECRET:
        raise HTTPException(403, "internal route: missing or wrong X-Internal-Secret")


SECRET_GUARD = [Depends(_guard)]


def _city_data() -> dict:
    if not os.path.exists(CITY_DATA_PATH):
        raise HTTPException(503, "city missions data file missing — ship public/geodata/city_missions/")
    with open(CITY_DATA_PATH) as f:
        data = json.load(f)
    if not data.get("schools"):
        raise HTTPException(503, "city missions data file has no schools")
    return data


def _child(child_id: str) -> uuid.UUID:
    try:
        cid = uuid.UUID(child_id)
    except ValueError:
        raise HTTPException(422, "child_id must be a UUID")
    if db.fetch_one("SELECT 1 FROM child_profiles WHERE child_id = %s", (cid,)) is None:
        raise HTTPException(404, "child not found")
    return cid


def _award(conn, cid: uuid.UUID, delta: int, reason: str, ref_id: str) -> None:
    """Append-only coin_ledger payout (missions.py pattern). coin_ledger.ref_id
    is UUID-typed (001_novice_3d_world.sql:185) while city missions reference
    string school/mission ids — derive a deterministic uuid5 so the ledger row
    stays traceable to its source id (uuid5('city_mission:M041') is stable)."""
    ref_uuid = uuid.uuid5(uuid.NAMESPACE_URL, f"city_mission:{ref_id}")
    cur = conn.cursor()
    cur.execute("SELECT COALESCE(MAX(balance_after), 0) FROM coin_ledger WHERE child_id = %s", (cid,))
    bal = cur.fetchone()[0]
    cur.execute("""INSERT INTO coin_ledger (child_id, delta, reason, ref_type, ref_id, balance_after)
                   VALUES (%s, %s, %s, 'city_mission', %s, %s)""",
                (cid, delta, reason, ref_uuid, bal + delta))


# --- GET /api/city/schools ---------------------------------------------------------

@router.get("/api/city/schools")
def list_schools() -> dict:
    """Real wg9x-4ke6 campuses (seeded by db/sql/008_city_missions.sql).
    Public: coordinates + names only, no child data."""
    rows = db.execute("""SELECT school_id, location_name, address, latitude, longitude,
                                grades_final_text, enu_x_m, enu_z_m, source_dataset
                         FROM city_schools ORDER BY school_id""")
    return {"schools": [
        {"school_id": r[0], "location_name": r[1], "address": r[2],
         "lat": r[3], "lon": r[4], "grades_final_text": r[5],
         "enu": {"x": r[6], "z": r[7]}, "source_dataset": r[8]}
        for r in rows
    ]}


class ClaimRequest(BaseModel):
    child_id: str
    crew_color: str = Field(default="#0279EE", pattern=r"^#[0-9a-fA-F]{6}$")


@router.post("/api/city/schools/{school_id}/claim", dependencies=SECRET_GUARD)
def claim_school(school_id: str, req: ClaimRequest) -> dict:
    """Idempotent banner claim. The (child_id, school_id) PK makes the second
    claim a no-op: 200 with already_claimed=True and coins_awarded=0."""
    cid = _child(req.child_id)
    school = db.fetch_one("SELECT location_name FROM city_schools WHERE school_id = %s", (school_id,))
    if school is None:
        raise HTTPException(404, f"unknown school {school_id!r}")
    with db.get_conn() as conn, conn.cursor() as cur:
        cur.execute("""INSERT INTO city_school_claims (child_id, school_id, crew_color)
                       VALUES (%s, %s, %s)
                       ON CONFLICT (child_id, school_id) DO NOTHING""",
                    (cid, school_id, req.crew_color))
        fresh = cur.rowcount == 1
        coins = SCHOOL_BANNER_COINS if fresh else 0
        if fresh:
            _award(conn, cid, coins, "city_school_banner", school_id)
        conn.commit()
        cur.execute("SELECT claimed_at FROM city_school_claims WHERE child_id=%s AND school_id=%s",
                    (cid, school_id))
        claimed_at = cur.fetchone()[0]
    return {"school_id": school_id, "location_name": school[0],
            "claimed": True, "already_claimed": not fresh,
            "coins_awarded": coins, "crew_color": req.crew_color,
            "claimed_at": claimed_at.isoformat()}


# --- GET /api/city/missions --------------------------------------------------------

@router.get("/api/city/missions", dependencies=SECRET_GUARD)
def city_missions(child_id: str) -> dict:
    """City mission statuses for the hub, built ONLY from real tables."""
    cid = _child(child_id)
    claims = db.execute("""SELECT school_id, crew_color, claimed_at
                           FROM city_school_claims WHERE child_id = %s ORDER BY claimed_at""", (cid,))
    claimed = [{"school_id": r[0], "crew_color": r[1], "claimed_at": r[2].isoformat()} for r in claims]
    states = db.execute("""SELECT mission_key, status, coins_awarded, payload, completed_at, updated_at
                           FROM city_mission_state WHERE child_id = %s""", (cid,))
    missions: dict[str, dict] = {}
    for key, status, coins, payload, completed_at, updated_at in states:
        missions[key] = {"status": status, "coins_awarded": coins, "payload": payload,
                         "completed_at": completed_at.isoformat() if completed_at else None,
                         "updated_at": updated_at.isoformat() if updated_at else None}
    for key in MISSION_KEYS:
        missions.setdefault(key, {"status": "new", "coins_awarded": 0, "payload": {},
                                  "completed_at": None, "updated_at": None})
    return {"child_id": str(cid),
            "claimed_schools": claimed,
            "n_schools_total": db.fetch_one("SELECT COUNT(*) FROM city_schools")[0],
            "missions": missions}


# --- POST /api/city/missions/complete ----------------------------------------------

class CompleteRequest(BaseModel):
    child_id: str
    mission_key: str
    content_id: str = Field(min_length=1, max_length=64)   # lichess puzzle_id | trap_id
    moves: list[str] = Field(min_length=1, max_length=12)


def _verify_line(fen_before: str, setup_uci: str | None, solution: list[str],
                 kid_moves: list[str]) -> None:
    """Replay the stored engine-verified line with python-chess. The kid plays
    every even ply (missions.py vault pattern); stored opponent replies are
    auto-played. ANY illegal or off-line move raises 400 — the server never
    trusts the client's correctness claim. setup_uci=None for positions that
    are already "live" (the trap punish_fen already includes the watch phase)."""
    board = chess.Board(fen_before)
    if setup_uci is not None:
        try:
            board.push(chess.Move.from_uci(setup_uci))
        except ValueError:
            raise HTTPException(500, "stored setup move is illegal — data file corrupted")
    kid_expected = solution[0::2]
    if len(kid_moves) != len(kid_expected):
        raise HTTPException(400, f"expected {len(kid_expected)} move(s), got {len(kid_moves)}")
    for ply, expected in enumerate(solution):
        if ply % 2 == 0:
            try:
                mv = chess.Move.from_uci(kid_moves[ply // 2])
            except ValueError:
                raise HTTPException(400, f"illegal move {kid_moves[ply // 2]!r}")
            if mv not in board.legal_moves or mv.uci() != expected:
                raise HTTPException(400, f"move {ply // 2 + 1} does not solve the puzzle")
            board.push(mv)
        else:
            try:
                board.push(chess.Move.from_uci(expected))
            except ValueError:
                raise HTTPException(500, "stored opponent reply is illegal — data file corrupted")


@router.post("/api/city/missions/complete", dependencies=SECRET_GUARD)
def mission_complete(req: CompleteRequest) -> dict:
    """Verify + pay a city mission. Idempotent per (child, mission):
    a replay returns already_completed=True with coins_awarded=0."""
    if req.mission_key not in MISSION_KEYS:
        raise HTTPException(422, f"mission_key must be one of {MISSION_KEYS}")
    cid = _child(req.child_id)
    data = _city_data()

    if req.mission_key == "knights_tour_cab":
        puzzle = next((p for p in data["knight_tour"]["puzzles"] if p["puzzle_id"] == req.content_id), None)
        if puzzle is None:
            raise HTTPException(404, f"unknown puzzle {req.content_id!r}")
        _verify_line(puzzle["fen_before"], puzzle["setup_move_uci"],
                     puzzle["solution_uci"], req.moves)
        coins = KNIGHT_CAB_COINS
        payload = {"cab_boost_until": (datetime.now(timezone.utc)
                                       + timedelta(seconds=CAB_BOOST_SECONDS)).isoformat(),
                   "speed_multiplier": data["knight_tour"]["speed_multiplier"],
                   "puzzle_id": puzzle["puzzle_id"]}
        event_note = f"cab boost +{CAB_BOOST_SECONDS}s"
    else:
        trap = next((t for t in data["dashboard_trap"]["traps"] if t["trap_id"] == req.content_id), None)
        if trap is None:
            raise HTTPException(404, f"unknown trap {req.content_id!r}")
        _verify_line(trap["punish_fen"], None, [trap["punish_uci"]], req.moves)
        coins = TRAP_TURBO_COINS
        payload = {"express_unlocked": True, "trap_id": trap["trap_id"]}
        event_note = "express train unlocked"

    with db.get_conn() as conn, conn.cursor() as cur:
        cur.execute("""INSERT INTO city_mission_state (child_id, mission_key, status, coins_awarded, payload)
                       VALUES (%s, %s, 'completed', %s, %s)
                       ON CONFLICT (child_id, mission_key) DO NOTHING""",
                    (cid, req.mission_key, coins, Jsonb(payload)))
        fresh = cur.rowcount == 1
        if fresh:
            _award(conn, cid, coins, f"city_{req.mission_key}", req.content_id)
        conn.commit()
    return {"mission_key": req.mission_key, "status": "completed",
            "already_completed": not fresh, "coins_awarded": coins if fresh else 0,
            "event_note": event_note}
