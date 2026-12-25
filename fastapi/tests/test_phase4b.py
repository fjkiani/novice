"""Phase 4B: Mistake-to-Mastery, missions, grounded cached LLM loop.

Proves every 4B loop against the real novice_test DB + Stockfish-verified
traps + deterministic grounding validator (adversarial: hallucinated moves
must be REJECTED).
"""
from __future__ import annotations

import json
import os
import sys
import uuid
from datetime import datetime, timedelta, timezone

import chess
import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "app"))

os.environ.setdefault("DATABASE_URL", "postgresql://postgres@/novice_test?host=/workspace/pgtmp&port=5433")

import db  # noqa: E402
from main import app  # noqa: E402

client = TestClient(app)

GUARD = "11111111-1111-4111-8111-111111111111"
ADA = "aaaaaaa1-0000-4000-8000-000000000001"
BEN = "aaaaaaa2-0000-4000-8000-000000000002"


@pytest.fixture()
def child():
    """A throwaway guardian+child profile (cascade-cleans its cards/missions)."""
    gid = uuid.uuid4()
    cid = uuid.uuid4()
    with db.get_conn() as conn, conn.cursor() as cur:
        cur.execute("""INSERT INTO guardians (guardian_id, email, password_hash, display_name)
                       VALUES (%s, %s, %s, %s)""",
                    (gid, f"t4b-{gid}@test.local", "x", "4B Guardian"))
        cur.execute("""INSERT INTO child_profiles (child_id, guardian_id, display_name)
                       VALUES (%s, %s, %s)""", (cid, gid, "4Bpytest"))
        conn.commit()
    yield cid
    with db.get_conn() as conn, conn.cursor() as cur:
        # blunder_telemetry is append-only by trigger; the fixture cleans its
        # own rows as superuser-equivalent by dropping the trigger temporarily
        cur.execute("ALTER TABLE blunder_telemetry DISABLE TRIGGER blunder_telemetry_append_only")
        cur.execute("DELETE FROM blunder_telemetry WHERE child_id = %s", (cid,))
        cur.execute("ALTER TABLE blunder_telemetry ENABLE TRIGGER blunder_telemetry_append_only")
        cur.execute("ALTER TABLE coin_ledger DISABLE TRIGGER coin_ledger_append_only")
        cur.execute("DELETE FROM coin_ledger WHERE child_id = %s", (cid,))
        cur.execute("ALTER TABLE coin_ledger ENABLE TRIGGER coin_ledger_append_only")
        cur.execute("DELETE FROM mission_runs WHERE child_id = %s", (cid,))
        cur.execute("DELETE FROM blunder_cards WHERE child_id = %s", (cid,))
        cur.execute("DELETE FROM games WHERE child_id = %s", (cid,))
        cur.execute("DELETE FROM child_profiles WHERE child_id = %s", (cid,))
        cur.execute("DELETE FROM guardians WHERE guardian_id = %s", (gid,))
        conn.commit()


def _seed_blunder(cid, motif="hung_piece", cp_loss=320, move_number=5):
    """Insert a synthetic blunder_telemetry row replayable by python-chess."""
    board = chess.Board()
    moves = ["e2e4", "e7e5", "g1f3", "b8c6", "f1c4"]  # kid plays the last one
    sans = []
    for u in moves:
        mv = chess.Move.from_uci(u)
        sans.append(board.san(mv))
        if u != moves[-1] or True:
            board.push(mv)
    # "mistake": the kid hangs the bishop — play Bxf7+?? then remove it...
    # simpler: the card serves fen_before with the kid to move; the mistake is
    # the LAST move; the better move is engine-best (stored as best_uci later).
    fen_before = chess.Board()
    for u in moves[:-1]:
        fen_before.push(chess.Move.from_uci(u))
    mistake = moves[-1]
    mistake_san = sans[-1]
    with db.get_conn() as conn, conn.cursor() as cur:
        cur.execute("""INSERT INTO games (child_id, pgn, result, opponent_kind)
                       VALUES (%s, %s, 'loss', 'boss_bot') RETURNING game_id""", (cid, "*"))
        gid = cur.fetchone()[0]
        after = chess.Board(fen_before.fen())
        after.push(chess.Move.from_uci(mistake))
        cur.execute("""INSERT INTO blunder_telemetry (game_id, child_id, move_number,
                       san_move, fen_before, fen_after, centipawn_loss, motif)
                       VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
                       RETURNING telemetry_id""",
                    (gid, cid, move_number, mistake_san, fen_before.fen(),
                     after.fen(), cp_loss, motif))
        conn.commit()
        return gid, cur.fetchone()[0], fen_before.fen(), mistake, mistake_san


# ---- mastery: mint -> serve -> review -> master ------------------------------

def test_mastery_mint_from_telemetry(child):
    gid, tid, fen_before, mistake, _san = _seed_blunder(child)
    r = client.post("/api/mastery/mint", json={"child_id": str(child)})
    assert r.status_code == 200, r.text
    assert r.json()["minted"] >= 1
    # idempotent: second mint does not duplicate
    r2 = client.post("/api/mastery/mint", json={"child_id": str(child)})
    assert r2.json()["minted"] == 0
    with db.get_conn() as conn, conn.cursor() as cur:
        cur.execute("""SELECT fen_before, played_uci, warning_kind, motif, box
                       FROM blunder_cards WHERE child_id = %s""", (child,))
        fen, played, warning, motif, box = cur.fetchone()
        assert fen == fen_before
        assert played == mistake
        assert motif == "hung_piece"
        assert warning == "Hanging"   # hung_piece -> Hanging warning
        assert box == 1


def test_mastery_review_srs_and_mastery_bonus(child):
    _seed_blunder(child)
    client.post("/api/mastery/mint", json={"child_id": str(child)})
    card = client.get(f"/api/mastery/next?child_id={child}").json()
    assert card["warning_kind"] == "Hanging"
    assert card["selector"] == "due"

    board = chess.Board(card["fen"])
    legal = [m.uci() for m in board.legal_moves if m.uci() != card_played_uci(card)]
    assert legal
    # a legal-but-not-the-mistake move: solved_alt path, demotes nothing
    r = client.post("/api/mastery/review", json={"card_id": card["card_id"], "move_uci": legal[0]})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["outcome"] == "solved_alt"
    assert body["hope_chess"] is True       # Threat/Hanging + not clean = hope chess
    assert body["hope_count"] == 1

    # illegal move rejected
    r_bad = client.post("/api/mastery/review", json={"card_id": card["card_id"], "move_uci": "e2e5"})
    assert r_bad.status_code == 400
    # replaying the original mistake rejected
    r_mistake = client.post("/api/mastery/review", json={"card_id": card["card_id"], "move_uci": card_played_uci(card)})
    assert r_mistake.status_code == 400


def card_played_uci(card):
    with db.get_conn() as conn, conn.cursor() as cur:
        cur.execute("SELECT played_uci FROM blunder_cards WHERE card_id = %s", (card["card_id"],))
        return cur.fetchone()[0]


def test_mastery_clean_streak_masters_and_pays(child):
    """3 clean reviews => MASTERED + bonus coins through the ledger."""
    _seed_blunder(child)
    client.post("/api/mastery/mint", json={"child_id": str(child)})
    with db.get_conn() as conn, conn.cursor() as cur:
        cur.execute("""SELECT card_id, fen_before, played_uci FROM blunder_cards WHERE child_id=%s""", (child,))
        card_id, fen_before, played = cur.fetchone()
        # set best_uci = a real legal move so 'clean' is reachable
        board = chess.Board(fen_before)
        best = next(m.uci() for m in board.legal_moves if m.uci() != played)
        cur.execute("UPDATE blunder_cards SET best_uci = %s WHERE card_id = %s", (best, card_id))
        conn.commit()
    for i in range(3):
        r = client.post("/api/mastery/review", json={"card_id": str(card_id), "move_uci": best})
        body = r.json()
        assert body["outcome"] == "clean"
        assert body["clean_streak"] == i + 1
    assert body["mastered"] is True
    assert body["coins_awarded"] == 25
    with db.get_conn() as conn, conn.cursor() as cur:
        cur.execute("""SELECT reason, delta FROM coin_ledger
                       WHERE child_id = %s AND reason = 'mastery_bonus'""", (child,))
        rows = cur.fetchall()
        assert rows and rows[0][1] == 25
        # interval_after recorded per review (receipt-auditable)
        cur.execute("""SELECT interval_after FROM blunder_reviews r
                       JOIN blunder_cards c ON c.card_id = r.card_id
                       WHERE c.child_id = %s ORDER BY r.reviewed_at""", (child,))
        labels = [x[0] for x in cur.fetchall()]
        assert labels == ["1d", "3d", "7d"]  # box 2,3,4 after clean streak from box 1


def test_mastery_weakest_theme_selector_1_in_4(child):
    """Every 4th serve uses the weakest theme (chess-review gap pattern)."""
    # two motifs, both with >=4 reviews: make 'missed_fork' the weakest (0 clean)
    for motif, cleans in (("missed_fork", 0), ("hung_piece", 4)):
        _seed_blunder(child, motif=motif)
    client.post("/api/mastery/mint", json={"child_id": str(child)})
    with db.get_conn() as conn, conn.cursor() as cur:
        cur.execute("SELECT card_id FROM blunder_cards WHERE child_id = %s", (child,))
        card_ids = [r[0] for r in cur.fetchall()]
        for i, cid_card in enumerate(card_ids):
            cur.execute("""SELECT motif FROM blunder_cards WHERE card_id=%s""", (cid_card,))
            motif = cur.fetchone()[0]
            for k in range(4):
                outcome = "clean" if (motif == "hung_piece" or k < cleans) else "wrong"
                if motif == "missed_fork":
                    outcome = "wrong"
                cur.execute("""INSERT INTO blunder_reviews (card_id, outcome, interval_after)
                               VALUES (%s, %s, '10m')""", (cid_card, outcome))
        conn.commit()
    # now 8 reviews exist; the next serve must come from the weakest theme
    r = client.get(f"/api/mastery/next?child_id={child}")
    body = r.json()
    assert body["selector"] == "weakest_theme"
    assert body["motif"] == "missed_fork"


# ---- missions: Vault Heist + Catch the Trap ---------------------------------

def test_vault_heist_full_win(child):
    r = client.post("/api/missions/vault-heist/start", json={"child_id": str(child)})
    assert r.status_code == 200, r.text
    run = r.json()
    assert run["n_puzzles"] == 5
    # solve all 5 with the stored solution's kid moves
    state_puzzle = run["first_puzzle"]
    run_id = run["run_id"]
    with db.get_conn() as conn, conn.cursor() as cur:
        cur.execute("SELECT content FROM mission_runs WHERE run_id = %s", (run_id,))
        content = cur.fetchone()[0]
    total_coins = 0
    for pz in content:
        kid_moves = pz["solution_uci"][0::2]
        res = client.post("/api/missions/vault-heist/move",
                          json={"run_id": run_id, "move_uci": kid_moves[0]}).json()
        assert res["solved"] is True
        if res["status"] == "won":
            total_coins = res["coins_awarded"]
    assert res["status"] == "won"
    assert total_coins == 50  # no strikes
    with db.get_conn() as conn, conn.cursor() as cur:
        cur.execute("""SELECT reason, delta FROM coin_ledger WHERE child_id=%s AND reason='mission_reward'""", (child,))
        assert cur.fetchone()[1] == 50
    # replaying a finished run is rejected
    r = client.post("/api/missions/vault-heist/move", json={"run_id": run_id, "move_uci": "a2a3"})
    assert r.status_code == 400


def test_vault_heist_three_strikes_lose(child):
    run = client.post("/api/missions/vault-heist/start", json={"child_id": str(child)}).json()
    run_id = run["run_id"]
    with db.get_conn() as conn, conn.cursor() as cur:
        cur.execute("SELECT content FROM mission_runs WHERE run_id = %s", (run_id,))
        content = cur.fetchone()[0]
    board = chess.Board(content[0]["fen_before"])
    board.push(chess.Move.from_uci(content[0]["setup_move_uci"]))
    wrong = next(m.uci() for m in board.legal_moves
                 if m.uci() != content[0]["solution_uci"][0::2][0])
    outcomes = [client.post("/api/missions/vault-heist/move", json={"run_id": run_id, "move_uci": wrong}).json()
                for _ in range(3)]
    assert [o["status"] for o in outcomes] == ["active", "active", "lost"]
    assert outcomes[-1]["coins_awarded"] == 0
    assert outcomes[0]["strikes_left"] == 2


def test_catch_the_trap_watch_then_punish(child):
    start = client.post("/api/missions/catch-the-trap/start", json={"child_id": str(child)}).json()
    assert start["watch_uci"], "watch phase must have auto-playable moves"
    assert start["board_fen"]
    # wrong punish -> lost, no coins
    board = chess.Board(start["board_fen"])
    punish = None
    with db.get_conn() as conn, conn.cursor() as cur:
        cur.execute("SELECT content FROM mission_runs WHERE run_id = %s", (start["run_id"],))
        punish = cur.fetchone()[0]["punish_uci"]
    wrong = next(m.uci() for m in board.legal_moves if m.uci() != punish)
    lost = client.post("/api/missions/catch-the-trap/answer", json={"run_id": start["run_id"], "move_uci": wrong}).json()
    assert lost["status"] == "lost"

    # fresh run: correct punish -> won + coins
    start2 = client.post("/api/missions/catch-the-trap/start", json={"child_id": str(child)}).json()
    won = client.post("/api/missions/catch-the-trap/answer", json={"run_id": start2["run_id"], "move_uci": punish}).json()
    assert won["status"] == "won"
    assert won["coins_awarded"] == 40
    with db.get_conn() as conn, conn.cursor() as cur:
        cur.execute("SELECT COUNT(*) FROM coin_ledger WHERE child_id=%s AND reason='mission_reward'", (child,))
        assert cur.fetchone()[0] == 1


def test_traps_engine_verified():
    """The shipped traps file must carry engine verification evidence."""
    with open(os.path.join(os.path.dirname(__file__), "..", "..", "db", "seed", "traps_verified.json")) as f:
        traps = json.load(f)
    assert len(traps) >= 3
    for t in traps:
        assert t["engine_eval_cp_mover"] >= 150
        # replay: lead-in + bait must be legal, punish must be legal at the end
        board = chess.Board()
        for u in t["watch_uci"]:
            board.push(chess.Move.from_uci(u))
        assert chess.Move.from_uci(t["punish_uci"]) in board.legal_moves
        assert board.fen() == t["punish_fen"]


# ---- coach: cache + grounding + ZIE -----------------------------------------

def test_coach_cache_second_hit_zero_llm(child):
    # unique legal position per run: seeded random walk (cache keys are global)
    import random
    rng = random.Random(str(child))
    b = chess.Board()
    for _ in range(6):
        moves = list(b.legal_moves)
        b.push(rng.choice(moves))
    fen = b.fen()
    mv = next(m.uci() for m in b.legal_moves)
    payload = {"child_id": str(child), "fen": fen, "motif": "hung_piece",
               "role": "kid", "move_uci": mv}
    r1 = client.post("/api/coach/comment", json=payload)
    assert r1.status_code == 200
    assert r1.json()["cache"] == "miss"
    r2 = client.post("/api/coach/comment", json=payload)
    assert r2.json()["cache"] == "hit"
    assert r2.json()["commentary"] == r1.json()["commentary"]
    # exactly ONE cache row and ONE ZIE record for the key
    with db.get_conn() as conn, conn.cursor() as cur:
        cur.execute("SELECT COUNT(*) FROM llm_commentary_cache WHERE fen=%s AND motif=%s AND move_uci=%s",
                    (fen, "hung_piece", mv))
        assert cur.fetchone()[0] == 1
        cur.execute("SELECT COUNT(*) FROM zie_training_records WHERE cache_key IN "
                    "(SELECT cache_key FROM llm_commentary_cache WHERE fen=%s)", (fen,))
        assert cur.fetchone()[0] >= 1


def test_coach_grounding_rejects_hallucinated_move(child):
    """Adversarial: an LLM (mocked) that hallucinates an illegal move must be
    REJECTED — the served commentary is the grounded template fallback, and the
    hallucinated text is never cached as grounded."""
    import main as main_mod
    from fastapi.testclient import TestClient as TC

    import random
    rng = random.Random("grounding-" + str(child))
    b = chess.Board()
    for _ in range(5):
        b.push(rng.choice(list(b.legal_moves)))
    fen = b.fen()
    played = next(m.uci() for m in b.legal_moves)
    # craft a hallucinated commentary referencing an illegal UCI move a1a9
    hallucinated = "Great move! Next try a1a9 to fork the rooks on a1 and h8."
    from coach import validate_grounding  # unit-level proof
    verdict = validate_grounding(hallucinated, fen, played)
    assert verdict["grounded"] is False
    assert "a1a9" in verdict["rejected"]

    # end-to-end: mock the LLM call to return the hallucinated text
    import coach as coach_mod
    original = coach_mod._openrouter
    coach_mod._openrouter = lambda req: (hallucinated, "mock-llm")
    coach_mod.DRY_RUN = False
    os.environ["OPENROUTER_API_KEY"] = "test-key"
    try:
        r = client.post("/api/coach/comment", json={
            "child_id": str(child), "fen": fen, "motif": "fork", "role": "kid", "move_uci": played})
        body = r.json()
        assert body["model"].endswith("grounded_fallback")
        assert body["grounded"] is True
        assert "a1a9" not in body["commentary"]
        with db.get_conn() as conn, conn.cursor() as cur:
            cur.execute("""SELECT grounded, commentary FROM llm_commentary_cache
                           WHERE fen=%s AND motif='fork' AND move_uci=%s""", (fen, played))
            row = cur.fetchone()
            assert row is not None
            g, commentary = row
            assert g is True
            assert "a1a9" not in commentary
            # the ZIE record carries the validator JSON with the rejection evidence
            cur.execute("""SELECT validator FROM zie_training_records WHERE fen=%s AND motif='fork'""", (fen,))
            vjson = cur.fetchone()[0]
            # (4C: was `vjson["moves_parsed"]`, which depended on the random
            # position — flaky — and the code discarded the rejection evidence)
            assert "a1a9" in vjson["llm_rejected"]["rejected"], "rejection evidence recorded"
            assert vjson["llm_rejected"]["grounded"] is False
    finally:
        coach_mod._openrouter = original
        coach_mod.DRY_RUN = os.environ.get("DRY_RUN", "1") == "1"
        os.environ.pop("OPENROUTER_API_KEY", None)


def test_coach_validates_played_move_legality(child):
    fen = chess.Board().fen()  # start position: e2e5 is never legal
    r = client.post("/api/coach/comment", json={
        "child_id": str(child), "fen": fen, "motif": "fork", "role": "kid", "move_uci": "e2e5"})
    assert r.status_code == 400  # e2e5 is not legal in the start position
