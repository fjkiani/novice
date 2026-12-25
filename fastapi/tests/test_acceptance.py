"""Phase 1 acceptance tests (FastAPI worker). Run with the zero-torch venv:
   PYTHONPATH=fastapi/app venv/bin/pytest fastapi/tests/test_acceptance.py -v
Requires: fresh DB migrated with db/sql/001_novice_3d_world.sql and fixture rows."""
import os
import io
import time
import uuid as uuidlib
from datetime import datetime, timedelta, timezone

import chess
import chess.engine
import chess.pgn
import jwt as pyjwt
import pytest
from fastapi.testclient import TestClient

import main
import db as dbm

client = TestClient(main.app)

# /internal/* is secret-locked in Phase 2; tests present the real secret.
IH = {"X-Internal-Secret": main.INTERNAL_SECRET}
def ipost(url, **kw):
    kw.setdefault("headers", IH)
    return client.post(url, **kw)


@pytest.fixture(scope="session", autouse=True)
def fixture_rows():
    """Seed one guardian, one child, coins, and a voice grant; yields ids."""
    g = str(uuidlib.uuid4()); c = str(uuidlib.uuid4())
    dbm.execute("INSERT INTO guardians (guardian_id, email, password_hash, display_name) VALUES (%s,%s,%s,%s)",
                (g, f"acc_{g[:8]}@test.local", "x", "Acceptance Parent"))
    dbm.execute("INSERT INTO child_profiles (child_id, guardian_id, display_name) VALUES (%s,%s,%s)",
                (c, g, "Acceptance Kid"))
    dbm.execute("""INSERT INTO coin_ledger (child_id, delta, reason, ref_type)
                   VALUES (%s, 1000, 'parent_gift', 'fixture')""", (c,))
    # idempotency: buy nothing pre-emptively; if a prior run already bought the emote
    # under this fresh child id it is impossible (fresh uuid), so no extra guard needed
    dbm.execute("""INSERT INTO livekit_voice_grants (child_id, room_name, token_jti,
                     granted_by_guardian_id, expires_at)
                   VALUES (%s, 'house/acceptance/table-1', %s, %s, now() + interval '1 hour')""",
                (c, f'jti-{uuidlib.uuid4()}', g))
    yield {"guardian_id": g, "child_id": c}
    # fixture rows stay; the slice DB is disposable


# ---------- T4a: boss move ----------
def test_boss_move_legal_and_calibrated():
    r = ipost("/internal/boss/move", json={
        "fen": chess.STARTING_FEN, "boss_elo": 400, "child_elo": 800})
    assert r.status_code == 200, r.text
    d = r.json()
    assert d["move_uci"] in [m.uci() for m in chess.Board(chess.STARTING_FEN).legal_moves]
    # sub-1100 calibration active: T(400) from the CORPUS-FITTED K_T
    # (Phase 4A continuous fit; the old 1.875 assumed the pinned K_T=1.0)
    import maia2_worker as mw
    assert d["temperature"] == pytest.approx(mw.Maia2Worker.calibration(400)[0])
    assert d["top_p"] == pytest.approx(mw.Maia2Worker.calibration(400)[1])

def test_boss_move_motif_sharp_mixing():
    # with motif_move given, q=0.15 mixing must eventually fire (p>99% over 30 tries)
    sources = set()
    for _ in range(30):
        d = ipost("/internal/boss/move", json={
            "fen": chess.STARTING_FEN, "boss_elo": 400, "child_elo": 800,
            "motif_move_uci": "g1f3"}).json()
        sources.add(d["source"])
    assert "motif_sharp" in sources

def test_boss_move_rejects_elo_out_of_range():
    r = ipost("/internal/boss/move", json={
        "fen": chess.STARTING_FEN, "boss_elo": 2400, "child_elo": 800})
    assert r.status_code == 422  # pydantic ge=250 le=1500

def test_boss_move_rejects_game_over():
    r = ipost("/internal/boss/move", json={
        "fen": "rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3",
        "boss_elo": 400, "child_elo": 800})
    assert r.status_code in (409, 422)  # game over (fool's mate) or position rejected


# ---------- T4b: analyze game -> blunder_telemetry -> boss_quests ----------
@pytest.fixture(scope="session")
def blunder_pgn():
    """A real self-play game (skill-0 engine, alternating depth 1/5 = junk moves)."""
    board = chess.Board()
    with chess.engine.SimpleEngine.popen_uci(os.environ.get("STOCKFISH_PATH", "/usr/games/stockfish")) as eng:
        eng.configure({"Skill Level": 0})  # weakest: guaranteed human-like junk
        while not board.is_game_over() and board.ply() < 80:
            mv = eng.play(board, chess.engine.Limit(depth=1 if board.ply() % 2 else 5)).move
            board.push(mv)
    return str(chess.pgn.Game.from_board(board.copy()))

def test_analyze_game_full_pipeline(blunder_pgn, fixture_rows):
    game_id = str(uuidlib.uuid4())
    r = ipost("/internal/analyze/game", json={
        "game_id": game_id, "child_id": fixture_rows["child_id"],
        "pgn": blunder_pgn, "child_elo": 800})
    assert r.status_code == 200, r.text
    d = r.json()
    assert d["plies_analyzed"] >= 20          # skill-0 games are short; 80-ply cap proven in benchmark (80 plies / 8.3s)
    assert d["blunders"] >= 3                 # skill-0 junk guarantees classified mistakes
    assert d["quest_id"] is not None          # boss quest spawned
    assert d["top_motifs"], "motif tally must be non-empty"
    # DB: telemetry rows are append-only and present
    rows = dbm.execute("SELECT COUNT(*) FROM blunder_telemetry WHERE game_id = %s", (game_id,))
    assert rows[0][0] == d["blunders"]
    q = dbm.execute("""SELECT boss_name, bot_elo, target_motifs, start_fen FROM boss_quests
                       WHERE quest_id = %s""", (d["quest_id"],))
    assert q and 250 <= q[0][1] <= 1500 and len(q[0][2]) >= 1
    # adversarial: malformed PGN rejected
    r2 = ipost("/internal/analyze/game", json={
        "game_id": str(uuidlib.uuid4()), "child_id": fixture_rows["child_id"], "pgn": "not a pgn"})
    assert r2.status_code == 422


# ---------- T5: purchase + overdraw ----------
def test_purchase_overdraw_then_success(fixture_rows):
    child = fixture_rows["child_id"]
    # fresh child has 1000 coins; emote_gg_wave costs 50 (seeded DDL price)
    r = client.post("/api/store/purchase", json={"child_id": child, "item_key": "emote_gg_wave"})
    assert r.status_code == 200, r.text
    assert r.json()["balance_after"] == 950 and r.json()["coins_spent"] == 50
    # double purchase blocked
    r2 = client.post("/api/store/purchase", json={"child_id": child, "item_key": "emote_gg_wave"})
    assert r2.status_code == 409
    # overdraw blocked by the append-only ledger trigger -> HTTP 402
    broke = str(uuidlib.uuid4())
    dbm.execute("INSERT INTO child_profiles (child_id, guardian_id, display_name) VALUES (%s,%s,'Broke')",
                (broke, fixture_rows["guardian_id"]))
    r3 = client.post("/api/store/purchase", json={"child_id": broke, "item_key": "emote_gg_wave"})
    assert r3.status_code == 402  # zero coins: trigger refuses negative balance


# ---------- Prompt 3: whitelist + voice ----------
def test_whitelist_direct_friend_and_guardianship_guard(fixture_rows):
    g, c = fixture_rows["guardian_id"], fixture_rows["child_id"]
    # second child under a second guardian
    g2 = str(uuidlib.uuid4()); c2 = str(uuidlib.uuid4())
    dbm.execute("INSERT INTO guardians (guardian_id, email, password_hash, display_name) VALUES (%s,%s,'x','Other')",
                (g2, f"acc2_{g2[:8]}@test.local"))
    dbm.execute("INSERT INTO child_profiles (child_id, guardian_id, display_name) VALUES (%s,%s,'Other Kid')",
                (c2, g2))
    # approved direct friend
    r = client.post("/api/parent/whitelist", json={
        "guardian_id": g, "child_id": c, "scope": "direct_friend",
        "target_child_id": c2, "decision": "approved"})
    assert r.status_code == 200, r.text
    # adversarial: approve a child NOT owned by the guardian -> trigger rejects
    r2 = client.post("/api/parent/whitelist", json={
        "guardian_id": g, "child_id": c2, "scope": "direct_friend",
        "target_child_id": c, "decision": "approved"})
    assert r2.status_code == 400
    assert "does not belong" in r2.json()["detail"]

def test_voice_token_gated_on_grant(fixture_rows):
    child = fixture_rows["child_id"]
    r = client.post("/api/voice/token", json={"child_id": child, "room_name": "house/acceptance/table-1"})
    assert r.status_code == 200, r.text
    claims = pyjwt.decode(r.json()["token"], "secret", algorithms=["HS256"])
    assert claims["video"]["roomJoin"] is True and claims["video"]["room"] == "house/acceptance/table-1"
    # adversarial: no grant for another room -> 403
    r2 = client.post("/api/voice/token", json={"child_id": child, "room_name": "house/strangers/lobby"})
    assert r2.status_code == 403
    # adversarial: grant that expires mid-session -> 403 after expiry passes
    # (DB CHECK voice_grant_expiry forbids inserting pre-expired rows, so grant 1s TTL)
    dbm.execute("""INSERT INTO livekit_voice_grants (child_id, room_name, token_jti,
                     granted_by_guardian_id, expires_at)
                   VALUES (%s, 'house/expired/table-1', %s, %s,
                           now() + interval '1 second')""",
                (child, f'jti-{uuidlib.uuid4()}', fixture_rows["guardian_id"]))
    time.sleep(2)
    r3 = client.post("/api/voice/token", json={"child_id": child, "room_name": "house/expired/table-1"})
    assert r3.status_code == 403


# ---------------------------------------------------------------------------
# Phase 1.5 turf loop (city hub): claim on boss win + live zone readout
# ---------------------------------------------------------------------------
def test_turf_claim_flips_flag_and_zone_readout(fixture_rows):
    """Crew child defeats Street Boss -> /internal/turf/claim flips the zone;
    GET /api/turf/zone/{id} returns the new controlling crew for the 3D flag."""
    g, c = fixture_rows["guardian_id"], fixture_rows["child_id"]
    crew = str(uuidlib.uuid4())
    zone = str(uuidlib.uuid4())
    dbm.execute("""INSERT INTO crews (crew_id, crew_name, crew_type, created_by_guardian_id)
                   VALUES (%s,%s,'pod',%s)""", (crew, f"turf-crew-{crew[:8]}", g))
    dbm.execute("""INSERT INTO crew_memberships (crew_id, member_type, child_id, member_role)
                   VALUES (%s,'child',%s,'member')""", (crew, c))
    import random as _random
    gx, gz = _random.randint(10, 99), _random.randint(10, 99)
    dbm.execute("""INSERT INTO turf_zones (turf_zone_id, zone_name, zone_type, grid_x, grid_z)
                   VALUES (%s,'Test Plaza','plaza',%s,%s)""", (zone, gx, gz))

    # claim (what the Colyseus room POSTs on boss checkmate)
    r = ipost("/internal/turf/claim",
                    json={"zone_id": zone, "child_id": c, "table_id": "boss-fork-wraith"})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["controlling_crew"].startswith("turf-crew-"), body
    assert body["controlling_crew_id"] == crew

    # live readout (what the 3D flag + radar HUD poll)
    r2 = client.get(f"/api/turf/zone/{zone}")
    assert r2.status_code == 200, r2.text
    zone_body = r2.json()
    assert zone_body["controlling_crew_id"] == crew
    assert zone_body["defense_rating"] == 10  # 0 + 10 per claim
    assert zone_body["zone_name"] == "Test Plaza"


def test_turf_claim_requires_crew(fixture_rows):
    """A child with no crew cannot flip turf (404) — no orphan control."""
    lone = str(uuidlib.uuid4())
    dbm.execute("""INSERT INTO child_profiles (child_id, guardian_id, display_name)
                   VALUES (%s,%s,'Lone Kid')""", (lone, fixture_rows["guardian_id"]))
    r = ipost("/internal/turf/claim",
                    json={"zone_id": str(uuidlib.uuid4()), "child_id": lone, "table_id": "table-1"})
    assert r.status_code == 404


# ---------------------------------------------------------------------------
# Phase 2 — Two-Face UI backend: internal-secret lock, live single-ply
# classifier, player summary, store catalog, category-exclusive equip,
# weekly digest, game-result coin credit, voice grant lifecycle.
# ---------------------------------------------------------------------------
def test_internal_routes_reject_missing_or_wrong_secret(fixture_rows):
    r = client.post("/internal/boss/move", json={
        "fen": chess.STARTING_FEN, "boss_elo": 400, "child_elo": 800})
    assert r.status_code == 403, r.text
    r2 = client.post("/internal/boss/move", headers={"X-Internal-Secret": "wrong"},
                     json={"fen": chess.STARTING_FEN, "boss_elo": 400, "child_elo": 800})
    assert r2.status_code == 403
    r3 = client.post("/internal/analyze/game", json={})
    assert r3.status_code == 403
    r4 = client.post("/internal/turf/claim", json={})
    assert r4.status_code == 403
    r5 = client.post("/internal/game/result", json={})
    assert r5.status_code == 403


def test_analyze_move_fast_and_classified(fixture_rows):
    """LIVE single-ply classifier: depth-10 Stockfish, budget ~120ms."""
    # white just can play Qxf7+ here; a clearly losing move is Qh5 x f7?? no —
    # use a position where a hanging-queen blunder exists: white plays Qh5xh7?? illegal;
    # instead: scholar position, white plays Nc3 (passable) vs best (Qxf7#).
    fen = "r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4"
    t0 = time.perf_counter()
    r = ipost("/internal/analyze/move", json={"fen_before": fen, "san": "Nc3"})
    dt_ms = (time.perf_counter() - t0) * 1000
    assert r.status_code == 200, r.text
    d = r.json()
    assert d["classification"] in ("mistake", "inaccuracy", "blunder")  # Qxf7# was on board
    assert d["centipawn_loss"] >= 60
    assert d["best_move_san"] == "Qxf7#"
    assert d["tip"], "kid-friendly tip required"
    # the best move itself classifies top-tier
    r2 = ipost("/internal/analyze/move", json={"fen_before": fen, "san": "Qxf7#"})
    assert r2.status_code == 200
    d2 = r2.json()
    assert d2["classification"] in ("brilliant", "great")
    assert d2["centipawn_loss"] == 0
    # latency budget (depth-10 single ply; CI variance tolerated at 500ms)
    assert dt_ms < 500, f"single-ply classify took {dt_ms:.0f}ms"


def test_player_summary_balance_and_inventory(fixture_rows):
    c = fixture_rows["child_id"]
    r = client.get(f"/api/player/summary?child_id={c}")
    assert r.status_code == 200, r.text
    d = r.json()
    assert d["coin_balance"] >= 950  # 1000 gift - 50 emote purchase
    assert any(i["item_key"] == "emote_gg_wave" for i in d["inventory"])
    r2 = client.get("/api/player/summary?child_id=not-a-uuid")
    assert r2.status_code == 422


def test_store_items_catalog_is_cosmetic_only(fixture_rows):
    r = client.get("/api/store/items")
    assert r.status_code == 200
    items = r.json()["items"]
    keys = {i["item_key"] for i in items}
    assert {"emote_gg_wave", "skin_knight_copper", "army_felt_animals",
            "clubhouse_bookshelf", "avatar_golden_crown", "skin_neon_army"} <= keys
    # schema guarantee surfaced through the API contract
    assert all(i["price_coins"] >= 0 for i in items)


def test_equip_category_exclusive(fixture_rows):
    c = fixture_rows["child_id"]
    # own both skins? only copper is affordable later; buy skin via ledger grant first
    dbm.execute("""INSERT INTO coin_ledger (child_id, delta, reason, ref_type)
                   VALUES (%s, 1000, 'parent_gift', 'fixture')""", (c,))
    r_buy1 = client.post("/api/store/purchase", json={"child_id": c, "item_key": "skin_knight_copper"})
    assert r_buy1.status_code == 200, r_buy1.text
    r_buy2 = client.post("/api/store/purchase", json={"child_id": c, "item_key": "skin_neon_army"})
    assert r_buy2.status_code == 200, r_buy2.text
    r1 = client.post("/api/store/equip", json={"child_id": c, "item_key": "skin_knight_copper"})
    assert r1.status_code == 200 and r1.json()["equipped_item_key"] == "skin_knight_copper"
    # equip the neon skin -> copper skin is auto-cleared (same category, one transaction)
    r2 = client.post("/api/store/equip", json={"child_id": c, "item_key": "skin_neon_army"})
    assert r2.status_code == 200 and r2.json()["equipped_item_key"] == "skin_neon_army"
    s = client.get(f"/api/player/summary?child_id={c}").json()
    equipped_skins = [i["item_key"] for i in s["inventory"] if i["category"] == "skin" and i["equipped"]]
    assert equipped_skins == ["skin_neon_army"]
    # equip something NOT owned -> 409
    r3 = client.post("/api/store/equip", json={"child_id": c, "item_key": "avatar_golden_crown"})
    assert r3.status_code == 409


def test_game_result_credits_coins_server_authoritative(fixture_rows):
    c = fixture_rows["child_id"]
    before = client.get(f"/api/player/summary?child_id={c}").json()["coin_balance"]
    r = ipost("/internal/game/result", json={
        "child_id": c, "table_id": "boss-fork-wraith",
        "pgn": "1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6 4. Qxf7#", "result": "win", "boss_table": True})
    assert r.status_code == 200, r.text
    d = r.json()
    assert d["coins_credited"] == 50
    assert d["balance_after"] == before + 50
    # friendly-table win: no coins (boss tables only)
    r2 = ipost("/internal/game/result", json={
        "child_id": c, "table_id": "table-1", "pgn": "1. e4 e5", "result": "win", "boss_table": False})
    assert r2.json()["coins_credited"] == 0


def test_parent_digest_shape(fixture_rows):
    c = fixture_rows["child_id"]
    r = client.get(f"/api/parent/digest?child_id={c}")
    assert r.status_code == 200, r.text
    d = r.json()
    assert d["games_played"] >= 1          # game_result test inserted one
    assert d["coins_earned"] >= 50
    assert d["coins_spent"] >= 0
    assert d["top_blunder_motif"] is None or isinstance(d["top_blunder_motif"], str)
    assert isinstance(d["motif_delta_vs_last_week"], int)


def test_voice_grant_mint_revoke_lifecycle(fixture_rows):
    g, c = fixture_rows["guardian_id"], fixture_rows["child_id"]
    room = f"pod-{c[:8]}"
    r = client.post("/api/parent/voice-grant", json={
        "guardian_id": g, "child_id": c, "room_name": room, "ttl_minutes": 5})
    assert r.status_code == 200, r.text
    grant_id = r.json()["grant_id"]
    # token mints while grant is live
    r2 = client.post("/api/voice/token", json={"child_id": c, "room_name": room})
    assert r2.status_code == 200
    # revoke -> token gate closes immediately
    r3 = client.post("/api/parent/voice-grant/revoke", json={"grant_id": grant_id})
    assert r3.status_code == 200 and r3.json()["revoked"] is True
    r4 = client.post("/api/voice/token", json={"child_id": c, "room_name": room})
    assert r4.status_code == 403
    # double revoke -> 404
    r5 = client.post("/api/parent/voice-grant/revoke", json={"grant_id": grant_id})
    assert r5.status_code == 404


def test_whitelist_revoke_supersedes_previous_approval(fixture_rows):
    """REGRESSION (e2e test 12): a revoke must retire earlier approved rows for
    the same (approver, target, scope) — the gate's EXISTS must go false."""
    g, c = fixture_rows["guardian_id"], fixture_rows["child_id"]
    g2 = str(uuidlib.uuid4()); friend = str(uuidlib.uuid4())
    dbm.execute("INSERT INTO guardians (guardian_id, email, password_hash, display_name) VALUES (%s,%s,'x','R')",
                (g2, f"rev_{g2[:8]}@test.local"))
    dbm.execute("INSERT INTO child_profiles (child_id, guardian_id, display_name) VALUES (%s,%s,'Revoked Kid')",
                (friend, g2))
    r = client.post("/api/parent/whitelist", json={
        "guardian_id": g, "child_id": c, "scope": "direct_friend",
        "target_child_id": friend, "decision": "approved"})
    assert r.status_code == 200
    # revoke -> the OLD approved row is retired, gate flips false
    r2 = client.post("/api/parent/whitelist", json={
        "guardian_id": g, "child_id": c, "scope": "direct_friend",
        "target_child_id": friend, "decision": "revoked"})
    assert r2.status_code == 200
    live = dbm.execute("""SELECT COUNT(*) FROM parent_whitelist_approvals
                          WHERE approving_child_id = %s AND whitelisted_child_id = %s
                            AND scope = 'direct_friend' AND status = 'approved'""",
                       (c, friend))
    assert live[0][0] == 0, "a stale approved row survived the revoke"
    # re-approve works (new row) and old rows stay retired
    r3 = client.post("/api/parent/whitelist", json={
        "guardian_id": g, "child_id": c, "scope": "direct_friend",
        "target_child_id": friend, "decision": "approved"})
    assert r3.status_code == 200
    live2 = dbm.execute("""SELECT COUNT(*) FROM parent_whitelist_approvals
                           WHERE approving_child_id = %s AND whitelisted_child_id = %s
                             AND scope = 'direct_friend' AND status = 'approved'""",
                        (c, friend))
    assert live2[0][0] == 1
