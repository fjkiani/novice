"""Phase 4C: real-path mastery (engine best/threat at mint), Heist Hub data
contract, Vault streak/bounty server state.

The 4B suite hand-wrote best_uci into the DB, so it never exercised the real
mint path (where best_uci was always ''). These tests go mint -> next ->
review -> MASTERED with NO hand-set columns.
"""
from __future__ import annotations

import os
import re
import sys
import uuid

import chess
import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "app"))
os.environ.setdefault("DATABASE_URL", "postgresql://postgres@/novice_test?host=/workspace/pgtmp&port=5433")

import db  # noqa: E402
import main  # noqa: E402
import mastery  # noqa: E402
import missions  # noqa: E402

client = TestClient(main.app)
ROOT = os.path.join(os.path.dirname(__file__), "..", "..")

FORK_FEN = "r3kb1r/pp3ppp/2p5/3N4/8/8/PPP2PPP/R3K2R w KQkq - 0 1"   # Nc7+ forks Ke8 + Ra8
HAS_ENGINE = os.path.isfile(os.environ.get("STOCKFISH_PATH", "/usr/games/stockfish"))


@pytest.fixture()
def child():
    gid, cid = uuid.uuid4(), uuid.uuid4()
    with db.get_conn() as conn, conn.cursor() as cur:
        cur.execute("""INSERT INTO guardians (guardian_id, email, password_hash, display_name)
                       VALUES (%s, %s, 'x', '4C Guardian')""", (gid, f"t4c-{gid}@test.local"))
        cur.execute("""INSERT INTO child_profiles (child_id, guardian_id, display_name)
                       VALUES (%s, %s, '4Cpytest')""", (cid, gid))
        conn.commit()
    yield cid
    with db.get_conn() as conn, conn.cursor() as cur:
        cur.execute("ALTER TABLE blunder_telemetry DISABLE TRIGGER blunder_telemetry_append_only")
        cur.execute("DELETE FROM blunder_telemetry WHERE child_id = %s", (cid,))
        cur.execute("ALTER TABLE blunder_telemetry ENABLE TRIGGER blunder_telemetry_append_only")
        cur.execute("ALTER TABLE coin_ledger DISABLE TRIGGER coin_ledger_append_only")
        cur.execute("DELETE FROM coin_ledger WHERE child_id = %s", (cid,))
        cur.execute("ALTER TABLE coin_ledger ENABLE TRIGGER coin_ledger_append_only")
        for t in ("mission_runs", "blunder_cards", "games", "child_profiles"):
            cur.execute(f"DELETE FROM {t} WHERE child_id = %s", (cid,))
        cur.execute("DELETE FROM guardians WHERE guardian_id = %s", (gid,))
        conn.commit()


def _seed_fork(cid):
    after = chess.Board(FORK_FEN)
    after.push_san("Nf4")
    with db.get_conn() as conn, conn.cursor() as cur:
        cur.execute("""INSERT INTO games (child_id, pgn, result, opponent_kind)
                       VALUES (%s, '1. Nf4 *', 'draw', 'boss_bot') RETURNING game_id""", (cid,))
        gid = cur.fetchone()[0]
        cur.execute("""INSERT INTO blunder_telemetry (game_id, child_id, move_number, san_move,
                       fen_before, fen_after, centipawn_loss, motif)
                       VALUES (%s, %s, 1, 'Nf4', %s, %s, 408, 'missed_fork')""",
                    (gid, cid, FORK_FEN, after.fen()))
        conn.commit()
    return gid


# ---- mastery: the REAL path ---------------------------------------------------

@pytest.mark.skipif(not HAS_ENGINE, reason="needs STOCKFISH_PATH")
def test_mint_fills_best_and_threat_with_engine(child):
    _seed_fork(child)
    assert client.post("/api/mastery/mint", json={"child_id": str(child)}).json()["minted"] == 1
    with db.get_conn() as conn, conn.cursor() as cur:
        cur.execute("SELECT best_uci, threat_uci, played_uci FROM blunder_cards WHERE child_id=%s", (child,))
        best, threat, played = cur.fetchone()
    assert best == "d5c7"          # Nc7+ fork (Stockfish-verified fixture)
    assert threat == "c6d5"        # what the opponent threatens if Ada passes
    assert played == "d5f4"


@pytest.mark.skipif(not HAS_ENGINE, reason="needs STOCKFISH_PATH")
def test_real_path_mint_clean_x3_masters_and_pays(child):
    """No hand-set columns: mint -> next -> 3 clean reviews -> MASTERED + 25."""
    _seed_fork(child)
    client.post("/api/mastery/mint", json={"child_id": str(child)})
    card = client.get(f"/api/mastery/next?child_id={child}").json()
    assert card["warning_kind"] == "Threat"
    assert card["threat_uci"] == "c6d5"
    assert card["clean_streak"] == 0 and card["mastery_target"] == 3
    assert "best_uci" not in card          # never leak the answer before the review
    intervals = []
    for i in range(3):
        body = client.post("/api/mastery/review",
                           json={"card_id": card["card_id"], "move_uci": "d5c7"}).json()
        assert body["outcome"] == "clean", body
        assert body["clean_streak"] == i + 1
        assert body["best_uci"] == "d5c7"
        assert body["best_targets"] == ["a8", "e8"]   # the forked rook + king
        intervals.append(body["interval"])
    assert intervals == ["1d", "3d", "7d"]
    assert body["mastered"] is True and body["coins_awarded"] == 25
    with db.get_conn() as conn, conn.cursor() as cur:
        cur.execute("SELECT delta FROM coin_ledger WHERE child_id=%s AND reason='mastery_bonus'", (child,))
        assert [r[0] for r in cur.fetchall()] == [25]


def test_mint_without_engine_stays_honestly_empty(child, monkeypatch):
    monkeypatch.setenv("STOCKFISH_PATH", "/nonexistent/stockfish")
    _seed_fork(child)
    client.post("/api/mastery/mint", json={"child_id": str(child)})
    with db.get_conn() as conn, conn.cursor() as cur:
        cur.execute("SELECT best_uci, threat_uci FROM blunder_cards WHERE child_id=%s", (child,))
        assert cur.fetchone() == ("", "")


def test_fork_targets_helper():
    assert mastery.fork_targets(FORK_FEN, "d5c7") == ["a8", "e8"]
    assert mastery.fork_targets(FORK_FEN, "") == []


# ---- Heist Hub ----------------------------------------------------------------

def _cards(cid):
    r = client.get(f"/api/missions/hub?child_id={cid}")
    assert r.status_code == 200, r.text
    return {c["key"]: c for c in r.json()["cards"]}


def test_hub_new_child_shows_no_invented_progress(child):
    cards = _cards(child)
    assert list(cards) == ["story_raid", "vault_heist", "catch_the_trap", "comeback_dojo"]
    assert all(c["stars"] is None for c in cards.values())
    assert cards["story_raid"]["status"] == "new"
    assert cards["comeback_dojo"]["status"] == "empty"
    assert [cards[k]["bounty"] for k in cards] == [50, 50, 40, 25]
    assert cards["story_raid"]["target_elo"] == 800
    assert cards["story_raid"]["zone"] == "Washington Square"


def test_hub_reflects_real_rows(child):
    # vault: clean win (0 strikes) -> 3 stars, best streak 5
    run = client.post("/api/missions/vault-heist/start", json={"child_id": str(child)}).json()
    with db.get_conn() as conn, conn.cursor() as cur:
        cur.execute("SELECT content FROM mission_runs WHERE run_id = %s", (run["run_id"],))
        content = cur.fetchone()[0]
    for pz in content:
        res = client.post("/api/missions/vault-heist/move",
                          json={"run_id": run["run_id"], "move_uci": pz["solution_uci"][0]}).json()
    assert res["status"] == "won" and res["best_streak"] == 5
    # trap: reverse one
    t = client.post("/api/missions/catch-the-trap/start", json={"child_id": str(child)}).json()
    with db.get_conn() as conn, conn.cursor() as cur:
        cur.execute("SELECT content FROM mission_runs WHERE run_id = %s", (t["run_id"],))
        punish = cur.fetchone()[0]["punish_uci"]
    assert client.post("/api/missions/catch-the-trap/answer",
                       json={"run_id": t["run_id"], "move_uci": punish}).json()["status"] == "won"
    # story raid: one real boss-table win row (what /internal/game/result writes)
    with db.get_conn() as conn, conn.cursor() as cur:
        cur.execute("""INSERT INTO games (child_id, room_id, pgn, result, opponent_kind)
                       VALUES (%s, 'boss-fork-wraith', '*', 'win', 'boss_bot')""", (child,))
        conn.commit()
    # dojo: one due card
    _seed_fork(child)
    client.post("/api/mastery/mint", json={"child_id": str(child)})

    c = _cards(child)
    assert c["vault_heist"]["wins"] == 1 and c["vault_heist"]["stars"] == 3
    assert c["vault_heist"]["best_streak"] == 5 and c["vault_heist"]["status"] == "cracked"
    assert c["catch_the_trap"]["reversed"] == 1 and c["catch_the_trap"]["stars"] == 1
    assert c["catch_the_trap"]["status_text"] == f"1/{c['catch_the_trap']['total_traps']} traps reversed"
    assert c["story_raid"]["wins"] == 1 and c["story_raid"]["status"] == "beaten"
    assert c["comeback_dojo"]["cards"] == 1 and c["comeback_dojo"]["due"] == 1
    assert c["comeback_dojo"]["status"] == "due"


def test_hub_rejects_bad_child():
    assert client.get("/api/missions/hub?child_id=not-a-uuid").status_code == 422
    assert client.get(f"/api/missions/hub?child_id={uuid.uuid4()}").status_code == 404


def test_hub_card_facts_match_their_sources():
    assert missions.STORY_RAID_COINS == main.BOSS_WIN_COINS
    room = open(os.path.join(ROOT, "novice-rooms", "src", "rooms", "ChessHouseRoom.ts")).read()
    block = room[room.index(f'boss.tableId = "{missions.STORY_RAID_TABLE}"'):]
    assert int(re.search(r"boss\.botElo = (\d+);", block).group(1)) == missions.STORY_RAID_ELO
    assert missions.TRAP_COINS == 40 and mastery.MASTERY_BONUS_COINS == 25


def test_trap_master_900_label_matches_the_elo_its_table_requests():
    """The Bryant nameplate/prompt say 900 ELO only because the room's
    boss-trap-master table really sends botElo 900 → boss_elo to the worker."""
    room = open(os.path.join(ROOT, "novice-rooms", "src", "rooms", "ChessHouseRoom.ts")).read()
    block = room[room.index('trapBoss.tableId = "boss-trap-master"'):]
    block = block[:block.index("this.state.tables.set(")]
    room_elo = int(re.search(r"trapBoss\.botElo = (\d+);", block).group(1))
    assert re.search(r'trapBoss\.bossQuestId = "[^"]+";', block), "must be a boss table (bossQuestId set)"
    assert "boss_elo: table.botElo" in room  # the value the maia2 request actually carries
    npc = open(os.path.join(ROOT, "novice-web", "components", "bossNpc.ts")).read()
    tm = npc[npc.index("export const TRAP_MASTER_NPC"):]
    client_elo = int(re.search(r"botElo: (\d+)", tm).group(1))
    assert room_elo == client_elo == 900
    assert 'tableId: "boss-trap-master"' in tm
    # the worker accepts that elo (BossMoveRequest bounds)
    assert main.BossMoveRequest(fen=chess.STARTING_FEN, boss_elo=room_elo, child_elo=800).boss_elo == 900


# ---- Vault console: streak + bounty are server state ------------------------------

def test_vault_streak_and_bounty_server_state(child):
    run = client.post("/api/missions/vault-heist/start", json={"child_id": str(child)}).json()
    assert run["streak"] == 0 and run["bounty"] == 50 and run["strikes"] == 0
    assert "server_now" in run and "deadline_at" in run
    with db.get_conn() as conn, conn.cursor() as cur:
        cur.execute("SELECT content FROM mission_runs WHERE run_id = %s", (run["run_id"],))
        content = cur.fetchone()[0]
    mv = lambda u: client.post("/api/missions/vault-heist/move",  # noqa: E731
                               json={"run_id": run["run_id"], "move_uci": u}).json()
    a = mv(content[0]["solution_uci"][0])
    assert a["streak"] == 1 and a["bounty"] == 50
    b = mv(content[1]["solution_uci"][0])
    assert b["streak"] == 2
    board = chess.Board(content[2]["fen_before"])
    board.push(chess.Move.from_uci(content[2]["setup_move_uci"]))
    wrong = next(m.uci() for m in board.legal_moves if m.uci() != content[2]["solution_uci"][0])
    w = mv(wrong)
    assert w["streak"] == 0 and w["strikes"] == 1 and w["bounty"] == 40
    c = mv(content[2]["solution_uci"][0])
    assert c["streak"] == 1 and c["best_streak"] == 2
    with db.get_conn() as conn, conn.cursor() as cur:
        cur.execute("SELECT streak, best_streak, strikes FROM mission_runs WHERE run_id=%s", (run["run_id"],))
        assert cur.fetchone() == (1, 2, 1)
