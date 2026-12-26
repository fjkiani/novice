"""Phase 5A city missions: school banner claim (idempotent, internal-secret
gated) + knight cab / trap turbo completions (server-verified moves, one-time
payouts). Runs against the real novice_test DB, same fixture pattern as
test_phase4b.py. The parent's gate runner applies db/sql/008_city_missions.sql
before these run; the fixture re-asserts the seeded school rows defensively
(INSERT ... ON CONFLICT DO NOTHING, same rows as the migration)."""
from __future__ import annotations

import json
import os
import sys
import uuid
from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "app"))

os.environ.setdefault("DATABASE_URL", "postgresql://postgres@/novice_test?host=/workspace/pgtmp&port=5433")

import db  # noqa: E402
import city_missions  # noqa: E402
from main import app  # noqa: E402

client = TestClient(app)

SECRET = os.environ.get("INTERNAL_SECRET", "dev-internal-secret")
HEADERS = {"x-internal-secret": SECRET}

GUARD = "11111111-1111-4111-8111-111111111111"
KID = "aaaaaaa5-0000-4000-8000-000000000005"


@pytest.fixture(scope="module", autouse=True)
def seeded_schools():
    """The 5 real wg9x-4ke6 rows (same values as db/sql/008_city_missions.sql)."""
    with db.get_conn() as conn, conn.cursor() as cur:
        cur.execute("""INSERT INTO city_schools (school_id, location_name, address, latitude,
                           longitude, grades_final_text, enu_x_m, enu_z_m, source_dataset)
                       VALUES ('M041','P.S. 041 Greenwich Village','116 WEST  11 STREET',
                               40.73545,-73.999094,'PK,0K,01,02,03,04,05',-1338.8,2018.19,'wg9x-4ke6'),
                              ('M174','Success Academy Union Square (Manhattan 1)','40 IRVING PLACE',
                               40.735361,-73.987064,'0K,01,02,03,04,05,06,07,08,09,10,11,12',-325.48,2028.08,'wg9x-4ke6'),
                              ('M340','Sixth Avenue Elementary School','590 SIXTH AVENUE',
                               40.739145,-73.995534,'0K,01,02,03,04,05',-1038.93,1607.32,'wg9x-4ke6'),
                              ('M347','The 47 American Sign Language & English Lower Scho','223 EAST 23 STREET',
                               40.738374,-73.981329,'PK,0K,01,02,03,04,05,06,07,08',157.6,1693.05,'wg9x-4ke6'),
                              ('M442','Ballet Tech, NYC Public School for Dance','890 BROADWAY',
                               40.738521,-73.989481,'04,05,06,07,08',-529.07,1676.71,'wg9x-4ke6')
                       ON CONFLICT (school_id) DO NOTHING""")
        conn.commit()
    yield


@pytest.fixture()
def child():
    """A throwaway guardian+child profile (cascade-cleans city rows)."""
    gid, cid = uuid.uuid4(), uuid.uuid4()
    with db.get_conn() as conn, conn.cursor() as cur:
        cur.execute("""INSERT INTO guardians (guardian_id, email, password_hash, display_name)
                       VALUES (%s, %s, %s, %s)""",
                    (gid, f"city-{gid}@test.local", "x", "City Guardian"))
        cur.execute("""INSERT INTO child_profiles (child_id, guardian_id, display_name)
                       VALUES (%s, %s, %s)""", (cid, gid, "Citypytest"))
        conn.commit()
    yield str(cid)
    with db.get_conn() as conn, conn.cursor() as cur:
        cur.execute("ALTER TABLE coin_ledger DISABLE TRIGGER coin_ledger_append_only")
        cur.execute("DELETE FROM coin_ledger WHERE child_id = %s", (cid,))
        cur.execute("ALTER TABLE coin_ledger ENABLE TRIGGER coin_ledger_append_only")
        cur.execute("DELETE FROM city_mission_state WHERE child_id = %s", (cid,))
        cur.execute("DELETE FROM city_school_claims WHERE child_id = %s", (cid,))
        cur.execute("DELETE FROM child_profiles WHERE child_id = %s", (cid,))
        cur.execute("DELETE FROM guardians WHERE guardian_id = %s", (gid,))
        conn.commit()


def _ledger_rows(cid: str) -> list[tuple]:
    return db.execute("""SELECT delta, reason, ref_type, ref_id FROM coin_ledger
                         WHERE child_id = %s ORDER BY entry_id""", (uuid.UUID(cid),))


# --- schools list -------------------------------------------------------------------

def test_schools_list_is_public_and_real():
    r = client.get("/api/city/schools")  # no secret: names + coords only
    assert r.status_code == 200
    schools = r.json()["schools"]
    assert len(schools) == 5
    by_id = {s["school_id"]: s for s in schools}
    assert set(by_id) == {"M041", "M174", "M340", "M347", "M442"}
    m041 = by_id["M041"]
    assert m041["location_name"] == "P.S. 041 Greenwich Village"
    assert m041["source_dataset"] == "wg9x-4ke6"
    for s in schools:
        assert isinstance(s["lat"], float) and isinstance(s["lon"], float)
        assert -74.05 < s["lon"] < -73.9 and 40.7 < s["lat"] < 40.8  # Manhattan corridor
        assert set(s["enu"]) == {"x", "z"}


# --- claim gating + idempotency -------------------------------------------------------

def test_claim_requires_internal_secret(child):
    r = client.post("/api/city/schools/M041/claim",
                    json={"child_id": child})  # no header
    assert r.status_code == 403
    r = client.post("/api/city/schools/M041/claim",
                    headers={"x-internal-secret": "wrong"},
                    json={"child_id": child})
    assert r.status_code == 403
    # nothing was written by either rejected attempt
    assert db.fetch_one("SELECT 1 FROM city_school_claims WHERE child_id = %s",
                        (uuid.UUID(child),)) is None


def test_claim_unknown_school_404(child):
    r = client.post("/api/city/schools/M999/claim", headers=HEADERS, json={"child_id": child})
    assert r.status_code == 404


def test_claim_unknown_child_404(child):
    r = client.post("/api/city/schools/M041/claim", headers=HEADERS,
                    json={"child_id": str(uuid.uuid4())})
    assert r.status_code == 404


def test_claim_is_idempotent_and_pays_once(child):
    first = client.post("/api/city/schools/M041/claim", headers=HEADERS,
                        json={"child_id": child, "crew_color": "#FD9BED"})
    assert first.status_code == 200
    body = first.json()
    assert body["claimed"] is True and body["already_claimed"] is False
    assert body["coins_awarded"] == city_missions.SCHOOL_BANNER_COINS
    assert body["crew_color"] == "#FD9BED"

    second = client.post("/api/city/schools/M041/claim", headers=HEADERS,
                         json={"child_id": child, "crew_color": "#FD9BED"})
    assert second.status_code == 200
    again = second.json()
    assert again["claimed"] is True and again["already_claimed"] is True
    assert again["coins_awarded"] == 0

    rows = _ledger_rows(child)
    assert len(rows) == 1                       # exactly one payout
    delta, reason, ref_type, ref_id = rows[0]
    assert delta == city_missions.SCHOOL_BANNER_COINS
    assert reason == "city_school_banner" and ref_type == "city_mission"
    # coin_ledger.ref_id is UUID-typed (001); city ids are stored as a
    # deterministic uuid5 so the row stays traceable to its school id
    assert ref_id == uuid.uuid5(uuid.NAMESPACE_URL, "city_mission:M041")
    assert db.fetch_one("SELECT COUNT(*) FROM city_school_claims WHERE child_id = %s",
                        (uuid.UUID(child),))[0] == 1


# --- missions hub ---------------------------------------------------------------------

def test_missions_requires_internal_secret(child):
    r = client.get(f"/api/city/missions?child_id={child}")
    assert r.status_code == 403


def test_missions_hub_reflects_claim(child):
    client.post("/api/city/schools/M174/claim", headers=HEADERS, json={"child_id": child})
    r = client.get(f"/api/city/missions?child_id={child}", headers=HEADERS)
    assert r.status_code == 200
    body = r.json()
    assert [c["school_id"] for c in body["claimed_schools"]] == ["M174"]
    assert body["n_schools_total"] == 5
    for key in ("knights_tour_cab", "dashboard_trap_turbo"):
        assert key in body["missions"] and body["missions"][key]["status"] == "new"


# --- mission completions (server-side move verification) ------------------------------

def _knight_puzzle() -> dict:
    data = json.load(open(city_missions.CITY_DATA_PATH))
    return data["knight_tour"]["puzzles"][0]


def _trap() -> dict:
    data = json.load(open(city_missions.CITY_DATA_PATH))
    return data["dashboard_trap"]["traps"][0]


def test_knight_complete_rejects_wrong_move(child):
    p = _knight_puzzle()
    kid_moves = p["solution_uci"][0::2]
    wrong = "a1a1" if kid_moves[0] != "a1a1" else "h1h1"
    r = client.post("/api/city/missions/complete", headers=HEADERS,
                    json={"child_id": child, "mission_key": "knights_tour_cab",
                          "content_id": p["puzzle_id"], "moves": [wrong] + kid_moves[1:]})
    assert r.status_code == 400
    assert db.fetch_one("SELECT 1 FROM city_mission_state WHERE child_id = %s",
                        (uuid.UUID(child),)) is None
    assert _ledger_rows(child) == []


def test_knight_complete_pays_once_and_sets_boost(child):
    p = _knight_puzzle()
    kid_moves = p["solution_uci"][0::2]
    r = client.post("/api/city/missions/complete", headers=HEADERS,
                    json={"child_id": child, "mission_key": "knights_tour_cab",
                          "content_id": p["puzzle_id"], "moves": kid_moves})
    assert r.status_code == 200
    body = r.json()
    assert body["already_completed"] is False
    assert body["coins_awarded"] == city_missions.KNIGHT_CAB_COINS

    replay = client.post("/api/city/missions/complete", headers=HEADERS,
                         json={"child_id": child, "mission_key": "knights_tour_cab",
                               "content_id": p["puzzle_id"], "moves": kid_moves})
    assert replay.status_code == 200
    assert replay.json()["already_completed"] is True
    assert replay.json()["coins_awarded"] == 0

    row = db.fetch_one("""SELECT payload FROM city_mission_state
                          WHERE child_id = %s AND mission_key = 'knights_tour_cab'""",
                       (uuid.UUID(child),))
    until = datetime.fromisoformat(row[0]["cab_boost_until"])
    assert until > datetime.now(timezone.utc)  # Vehicles reads this for the 60 s boost
    assert until < datetime.now(timezone.utc) + timedelta(seconds=city_missions.CAB_BOOST_SECONDS + 5)
    assert len(_ledger_rows(child)) == 1


def test_trap_complete_pays_once_and_unlocks_express(child):
    t = _trap()
    r = client.post("/api/city/missions/complete", headers=HEADERS,
                    json={"child_id": child, "mission_key": "dashboard_trap_turbo",
                          "content_id": t["trap_id"], "moves": [t["punish_uci"]]})
    assert r.status_code == 200
    body = r.json()
    assert body["coins_awarded"] == city_missions.TRAP_TURBO_COINS
    row = db.fetch_one("""SELECT payload FROM city_mission_state
                          WHERE child_id = %s AND mission_key = 'dashboard_trap_turbo'""",
                       (uuid.UUID(child),))
    assert row[0]["express_unlocked"] is True  # Transit reads this flag

    wrong = client.post("/api/city/missions/complete", headers=HEADERS,
                        json={"child_id": child, "mission_key": "dashboard_trap_turbo",
                              "content_id": t["trap_id"], "moves": ["e2e4"]})
    assert wrong.status_code == 400            # off-line punish rejected
    assert len(_ledger_rows(child)) == 1       # still exactly one payout


def test_complete_unknown_ids_rejected(child):
    r = client.post("/api/city/missions/complete", headers=HEADERS,
                    json={"child_id": child, "mission_key": "knights_tour_cab",
                          "content_id": "NOPE", "moves": ["e2e4"]})
    assert r.status_code == 404
    r = client.post("/api/city/missions/complete", headers=HEADERS,
                    json={"child_id": child, "mission_key": "not_a_mission",
                          "content_id": "x", "moves": ["e2e4"]})
    assert r.status_code == 422
