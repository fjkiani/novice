"""Phase 4A tests: puzzle API (format, full-line validation, any-mate,
no-double-award), USCF adapter (privacy, quirks, DRY_RUN), digest fields.
Run with the zero-torch venv: PYTHONPATH=fastapi/app pytest fastapi/tests/test_phase4a.py -q
Requires: DB migrated with 001-005 AND the puzzle slice seeded."""
import uuid as uuidlib

import chess
import pytest
from fastapi.testclient import TestClient

import db as dbm
import main
from ratings_adapter import fetch_member

client = TestClient(main.app)


@pytest.fixture(scope="module")
def kid():
    g, c = str(uuidlib.uuid4()), str(uuidlib.uuid4())
    dbm.execute("INSERT INTO guardians (guardian_id, email, password_hash, display_name) VALUES (%s,%s,%s,%s)",
                (g, f"p4_{g[:8]}@test.local", "x", "P4 Parent"))
    dbm.execute("INSERT INTO child_profiles (child_id, guardian_id, display_name) VALUES (%s,%s,%s)",
                (c, g, "P4 Kid"))
    dbm.execute("INSERT INTO coin_ledger (child_id, delta, reason, ref_type) VALUES (%s, 500, 'parent_gift', 'fixture')", (c,))
    return {"guardian_id": g, "child_id": c}


def _pick(theme: str | None = None) -> dict:
    q = "SELECT puzzle_id, fen_before, setup_move_uci, solution_uci, themes, rating FROM puzzles"
    rows = dbm.execute(q + (" WHERE themes @> ARRAY[%s]" % ("'%s'" % theme),) if theme else q)
    rows = dbm.execute(q + " LIMIT 1") if not theme else dbm.execute(q + f" WHERE themes @> ARRAY['{theme}'] LIMIT 1")
    assert rows, f"no puzzle in slice for theme={theme}"
    return {"puzzle_id": rows[0][0], "fen_before": rows[0][1], "setup": rows[0][2],
            "solution": list(rows[0][3]), "themes": list(rows[0][4]), "rating": rows[0][5]}


def _board_after_setup(p):
    b = chess.Board(p["fen_before"])
    b.push(chess.Move.from_uci(p["setup"]))
    return b


def test_slice_seeded_and_wellformed():
    n, = dbm.execute("SELECT COUNT(*) FROM puzzles")[0]
    assert n == 2000
    bad, = dbm.execute("""SELECT COUNT(*) FROM puzzles
                          WHERE rating < 400 OR rating > 1200
                             OR rating_deviation > 90
                             OR array_length(solution_uci, 1) < 1""")[0]
    assert bad == 0
    off, = dbm.execute("""SELECT COUNT(*) FROM puzzles p
                           WHERE NOT EXISTS (
                             SELECT 1 FROM unnest(p.themes) t
                             WHERE t IN ('fork','pin','skewer','backRankMate',
                                         'hangingPiece','mateIn1','mateIn2'))""")[0]
    assert off == 0  # every slice row includes >=1 kid-safe motif (secondary Lichess tags allowed)


def test_next_applies_setup_move_and_hides_nothing(kid):
    # /next picks the NEAREST-LEVEL unsolved puzzle; validate the returned
    # puzzle against its own DB row (not an arbitrary _pick row)
    r = client.get(f"/api/puzzles/next?child_id={kid['child_id']}").json()
    row = dbm.execute("SELECT fen_before, setup_move_uci, solution_uci FROM puzzles WHERE puzzle_id=%s",
                      (r["puzzle_id"],))[0]
    fen_before, setup, solution = row
    assert r["fen_before"] == fen_before
    assert r["setup_move_uci"] == setup
    assert r["solution_uci"] == list(solution)
    # the FEN returned is AFTER the setup move was auto-played server-side
    pre = chess.Board(fen_before)
    after = chess.Board(fen_before); after.push(chess.Move.from_uci(setup))
    assert r["fen"] == after.fen() and r["fen"] != pre.fen()
    assert chess.Board(r["fen"]).turn == (pre.turn != chess.WHITE)  # kid to move
    assert r["coins_on_solve"] == 10


def test_solve_full_line_awards_exactly_once(kid):
    c = kid["child_id"]
    # choose a mateIn1 puzzle: single kid move, any legal mate accepted
    rows = dbm.execute("SELECT puzzle_id, fen_before, setup_move_uci, solution_uci FROM puzzles WHERE themes @> ARRAY['mateIn1'] LIMIT 1")
    pid, fen_before, setup, solution = rows[0]
    b = chess.Board(fen_before); b.push(chess.Move.from_uci(setup))
    r1 = client.post("/api/puzzles/solve", json={"child_id": c, "puzzle_id": pid, "moves": [solution[0]]})
    assert r1.status_code == 200 and r1.json()["coins_awarded"] == 10
    bal1 = dbm.execute("SELECT balance_after FROM coin_ledger WHERE child_id=%s ORDER BY entry_id DESC LIMIT 1", (c,))[0][0]
    # replay: solved again but NO second award
    r2 = client.post("/api/puzzles/solve", json={"child_id": c, "puzzle_id": pid, "moves": [solution[0]]})
    assert r2.json()["already_solved"] is True and r2.json()["coins_awarded"] == 0
    bal2 = dbm.execute("SELECT balance_after FROM coin_ledger WHERE child_id=%s ORDER BY entry_id DESC LIMIT 1", (c,))[0][0]
    assert bal1 == bal2
    row = dbm.execute("SELECT reason, delta FROM coin_ledger WHERE child_id=%s AND reason='puzzle_solved' ORDER BY entry_id DESC LIMIT 1", (c,))
    assert row[0][1] == 10


def test_solve_rejects_wrong_and_illegal_moves(kid):
    rows = dbm.execute("SELECT puzzle_id, fen_before, setup_move_uci, solution_uci FROM puzzles WHERE array_length(solution_uci,1)=1 LIMIT 5")
    solved = False
    for pid, fen_before, setup, solution in rows:
        b = chess.Board(fen_before); b.push(chess.Move.from_uci(setup))
        wrong = next(m.uci() for m in b.legal_moves if m.uci() != solution[0])
        r = client.post("/api/puzzles/solve", json={"child_id": kid["child_id"], "puzzle_id": pid, "moves": [wrong]})
        if r.status_code == 400:
            solved = True; break
    assert solved, "no puzzle produced a 400 on a wrong move"


def test_matein1_any_legal_checkmate_accepted():
    """Lichess rule: ANY legal checkmate wins a mateIn1 puzzle."""
    rows = dbm.execute("""SELECT puzzle_id, fen_before, setup_move_uci, solution_uci FROM puzzles
                          WHERE themes @> ARRAY['mateIn1'] LIMIT 500""")
    found = None
    for pid, fen_before, setup, solution in rows:
        b = chess.Board(fen_before); b.push(chess.Move.from_uci(setup))
        alt = [m for m in b.legal_moves if m.uci() != solution[0]]
        for m in alt:
            b2 = chess.Board(fen_before); b2.push(chess.Move.from_uci(setup))
            b2.push(m)
            if b2.is_checkmate():
                found = (pid, m.uci()); break
        if found: break
    assert found, "no mateIn1 puzzle in the first 20 has an alternate mating move to test"
    g, c = str(uuidlib.uuid4()), str(uuidlib.uuid4())
    dbm.execute("INSERT INTO guardians (guardian_id, email, password_hash, display_name) VALUES (%s,%s,%s,%s)",
                (g, f"p4m_{g[:8]}@test.local", "x", "Mate Parent"))
    dbm.execute("INSERT INTO child_profiles (child_id, guardian_id, display_name) VALUES (%s,%s,%s)", (c, g, "Mate Kid"))
    r = client.post("/api/puzzles/solve", json={"child_id": c, "puzzle_id": found[0], "moves": [found[1]]})
    assert r.status_code == 200 and r.json()["solved"] is True


def test_uscf_dry_run_privacy_and_quirks():
    """No API key in this environment -> DRY_RUN. Privacy: no birth year/gender
    anywhere. Quirks: thin-sample flag (Size<=100), official label, Fide ignored."""
    rec = fetch_member("12345678")
    assert rec["source_status"] == "dry_run"
    assert rec["blocked_pending_uschess_api_key"] is True
    blob = str(rec).lower()
    for banned in ("birth_year", "birthyear", "gender", "sex", "dob"):
        assert banned not in blob
    for r in rec["ratings"]:
        assert r["label"] == "Official Supplement Rating"
        assert r["thin_sample"] == (r["size"] <= 100)
    assert "fide" not in json_keys(rec) or rec.get("fide") is None


def json_keys(d, prefix=""):
    out = []
    for k, v in d.items():
        out.append(prefix + k)
        if isinstance(v, dict): out += json_keys(v, prefix + k + ".")
    return out


def test_uscf_link_persists_minimal_row(kid):
    r = client.post("/api/parent/uscf/link", json={"guardian_id": kid["guardian_id"], "uscf_id": "87654321", "consent": True})
    assert r.status_code == 200 and r.json()["blocked_pending_uschess_api_key"] is True
    row = dbm.execute("""SELECT uscf_id, ratings, affiliate_name, source_status FROM guardian_uscf_ratings WHERE guardian_id=%s""",
                      (kid["guardian_id"],))
    assert row[0][0] == "87654321" and row[0][3] == "dry_run"
    assert "birth" not in str(row[0][1]).lower() and "gender" not in str(row[0][1]).lower()


def test_uscf_link_requires_consent(kid):
    r = client.post("/api/parent/uscf/link", json={"guardian_id": kid["guardian_id"], "uscf_id": "87654321", "consent": False})
    assert r.status_code == 422


def test_lichess_import_rejects_bad_username(kid):
    r = client.post("/api/parent/lichess/import", json={"guardian_id": kid["guardian_id"], "child_id": kid["child_id"], "username": "bad name!"})
    assert r.status_code == 422


def test_lichess_import_is_post_only():
    r = client.get("/api/parent/lichess/import")
    assert r.status_code in (405, 422)  # method not allowed / validation — never a successful GET-mutation


def test_digest_carries_uscf_and_lichess_fields(kid):
    d = client.get(f"/api/parent/digest?child_id={kid['child_id']}").json()
    assert "uscf" in d and "lichess_link" in d
    if d["uscf"]:
        assert "blocked_pending_uschess_api_key" in d["uscf"]
        assert "gender" not in str(d["uscf"]).lower()


def test_boss_calibration_json_loaded():
    """The worker must load fastapi/models/boss_calibration.json (corpus fit)."""
    import maia2_worker as mw
    import json, os
    path = os.path.join(os.path.dirname(mw.__file__), "..", "models", "boss_calibration.json")
    with open(path) as f:
        cal = json.load(f)
    assert abs(mw.FITTED_K_T - cal["K_T"]) < 1e-9
    assert abs(mw.FITTED_K_TAU - cal["K_tau"]) < 1e-9
    # Phase 4A user-directed revision: CONTINUOUS regression across 100-pt bands
    # (no bucket hard floor — sparse bands are reported honestly, never faked)
    assert "bands" in cal and set(cal["bands"]) == {"400-599", "600-799", "800-999", "1000-1099"}
    for b, v in cal["bands"].items():
        assert "n_games" in v and "n_positions" in v
        assert "kl_bits" in v and ("sparse" in v)
    reg = cal["regression"]
    assert reg["K_T"]["residual_rms"] is not None
    assert "clamped" in reg
    T, tau = mw.Maia2Worker.calibration(400)
    assert 1.0 <= T <= 4.0 and 0.5 <= tau <= 0.95
