"""
main.py — Novice Phase 1 FastAPI worker. ZERO TORCH: onnxruntime + chess + fastapi + psycopg only.

Routes (per Phase 1 contract):
  POST /internal/boss/move      — Maia-2 FP32 ONNX + sub-1100 T/top-p sampler + q=0.15 motif mixing
  POST /internal/analyze/game   — Stockfish 16 UCI depth-12/MultiPV-3, patzer-inspired
                                  classification -> blunder_telemetry -> boss_quests spawn
  POST /api/parent/whitelist    — guardian approve/revoke (DB trigger guards guardianship)
  POST /api/voice/token         — LiveKit JWT, gated on unexpired livekit_voice_grants
  POST /api/store/purchase      — cosmetic-only purchase through append-only coin_ledger
"""
from __future__ import annotations

import os
import time
from datetime import datetime, timedelta, timezone
from typing import Annotated, Literal
from uuid import UUID, uuid4

import chess
import jwt as pyjwt
import numpy as np
from fastapi import Depends, FastAPI, Header, HTTPException, Request
from psycopg.types.json import Jsonb
from pydantic import BaseModel, Field

from maia2_worker import get_worker
from stockfish_analyzer import analyze_game, classify_single_move, detect_motif, BlunderRecord
import db

app = FastAPI(title="novice-worker", version="0.2.0")

# Phase 2: every /internal/* route requires X-Internal-Secret. The Next.js BFF
# and the Colyseus worker hold the secret server-side; browsers never see it.
INTERNAL_SECRET = os.environ.get("INTERNAL_SECRET", "dev-internal-secret")


def internal_guard(request: Request) -> None:
    """FastAPI dependency: resolved BEFORE body validation, so a missing or
    wrong secret yields 403 even with an invalid body."""
    if request.headers.get("x-internal-secret") != INTERNAL_SECRET:
        raise HTTPException(403, "internal route: missing or wrong X-Internal-Secret")


GUARD = [Depends(internal_guard)]

LIVEKIT_API_KEY = os.environ.get("LIVEKIT_API_KEY", "devkey")
LIVEKIT_API_SECRET = os.environ.get("LIVEKIT_API_SECRET", "secret")  # .env in prod
VOICE_GRANT_TTL_S = 3600

class BossMoveRequest(BaseModel):
    fen: str
    boss_elo: int = Field(ge=250, le=1500)
    child_elo: int = Field(ge=100, le=3000)
    motif_move_uci: str | None = None

class BossMoveResponse(BaseModel):
    move_uci: str
    san: str
    source: str
    value_head: float
    temperature: float | None
    top_p: float | None

@app.post("/internal/boss/move", response_model=BossMoveResponse, dependencies=GUARD)
def boss_move(req: BossMoveRequest) -> BossMoveResponse:
    board = chess.Board(req.fen)
    if board.is_game_over():
        raise HTTPException(409, "position is game over")
    worker = get_worker()
    pick = worker.sample_move(req.fen, req.boss_elo, req.child_elo, req.motif_move_uci)
    move = chess.Move.from_uci(pick["move_uci"])
    return BossMoveResponse(move_uci=pick["move_uci"], san=board.san(move),
                            source=pick["source"], value_head=pick["value_head"],
                            temperature=pick["temperature"], top_p=pick["top_p"])


class AnalyzeGameRequest(BaseModel):
    game_id: str
    child_id: str
    pgn: str
    child_elo: int = Field(ge=100, le=3000, default=800)

class AnalyzeGameResponse(BaseModel):
    plies_analyzed: int
    blunders: int
    quest_id: str | None
    top_motifs: list[str]

@app.post("/internal/analyze/game", response_model=AnalyzeGameResponse, dependencies=GUARD)
def analyze(req: AnalyzeGameRequest) -> AnalyzeGameResponse:
    try:
        plies = analyze_game(req.pgn)
    except ValueError as e:
        raise HTTPException(422, str(e))
    if not plies:
        raise HTTPException(422, "no plies analyzed")

    try:
        gid, cid = UUID(req.game_id), UUID(req.child_id)
    except ValueError as e:
        raise HTTPException(422, f"bad uuid: {e}")

    # persist game row
    db.execute("""INSERT INTO games (game_id, child_id, pgn, result, opponent_kind)
                  VALUES (%s, %s, %s, 'loss', 'boss_bot')
                  ON CONFLICT (game_id) DO NOTHING""",
               (gid, cid, req.pgn))

    # blunder rows (append-only table) + motif tally
    motif_counts: dict[str, int] = {}
    blunders: list[BlunderRecord] = []
    blunder_rows: list[tuple] = []
    # replay mainline once, snapshot board-after each ply for motif detection
    import io
    game = chess.pgn.read_game(io.StringIO(req.pgn))
    walk = game.board()
    boards_after: dict[int, chess.Board] = {}
    for mv in game.mainline_moves():
        walk.push(mv)
        boards_after[walk.ply()] = walk.copy()
    for ply in plies:
        board_after = boards_after[ply.move_number]
        if ply.classification in ("blunder", "mistake"):
            motif, tags = detect_motif(ply, board_after)
            rec = BlunderRecord(ply.move_number, ply.san, ply.fen_before, board_after.fen(),
                                ply.centipawn_loss, motif, tags)
            blunders.append(rec)
            motif_counts[motif] = motif_counts.get(motif, 0) + 1
            blunder_rows.append((gid, cid, rec.move_number, rec.san_move,
                                 rec.fen_before, rec.fen_after, rec.centipawn_loss,
                                 rec.motif, rec.motif_tags))
    if blunder_rows:
        with db.get_conn() as conn, conn.cursor() as cur:
            for r in blunder_rows:
                cur.execute("""INSERT INTO blunder_telemetry
                    (game_id, child_id, move_number, san_move, fen_before, fen_after,
                     centipawn_loss, motif, motif_tags, analysis_meta)
                    VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)""", (*r, Jsonb({"depth": 12, "multipv": 3})))
            conn.commit()

    # quest spawn: top motif from this game (last-5 aggregation is the SQL's job in prod)
    quest_id = None
    if motif_counts:
        top = max(motif_counts, key=motif_counts.get)
        # pull example telemetry ids + pick a rigged start FEN (boss's motif on board)
        rows = db.execute("""SELECT telemetry_id FROM blunder_telemetry
                             WHERE game_id = %s AND motif = %s LIMIT 5""", (req.game_id, top))
        tel_ids = [r[0] for r in rows]
        boss_fen = blunders[[b.motif for b in blunders].index(top)].fen_after
        quest_id = str(uuid4())
        from uuid import UUID as _U
        db.execute("""INSERT INTO boss_quests (quest_id, child_id, boss_name, narrative,
                        start_fen, bot_model, bot_elo, target_motifs, source_telemetry_ids,
                        xp_reward, coin_reward, status, expires_at)
                      VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,'offered', %s)""",
                   (_U(quest_id), _U(req.child_id),
                    {"missed_fork": "The Fork Wraith", "hung_piece": "The Gremlin",
                     "hung_queen": "The Queen Eater", "back_rank_mate": "Back-Rank Baron"}.get(top, "The Prowler"),
                    Jsonb({"act1": f"Your {top} appearances this game have awakened a boss."}),
                    boss_fen, "maia2_rapid",
                    max(250, min(1500, req.child_elo)), [top], tel_ids, 120, 80,
                    (datetime.now(timezone.utc) + timedelta(days=7)).isoformat()))
    return AnalyzeGameResponse(plies_analyzed=len(plies), blunders=len(blunders),
                               quest_id=quest_id,
                               top_motifs=[m for m, _ in sorted(motif_counts.items(), key=lambda kv: -kv[1])])


class WhitelistRequest(BaseModel):
    guardian_id: str
    child_id: str
    scope: Literal["direct_friend", "crew", "coach"]
    target_child_id: str | None = None
    target_crew_id: str | None = None
    target_coach_guardian_id: str | None = None
    decision: Literal["approved", "revoked", "pending"]

@app.post("/api/parent/whitelist")
def whitelist(req: WhitelistRequest) -> dict:
    target_col = {"direct_friend": "whitelisted_child_id", "crew": "whitelisted_crew_id",
                  "coach": "whitelisted_guardian_coach_id"}[req.scope]
    target_val = {"direct_friend": req.target_child_id, "crew": req.target_crew_id,
                  "coach": req.target_coach_guardian_id}[req.scope]
    if target_val is None:
        raise HTTPException(422, f"scope={req.scope} requires its target id")
    try:
        from uuid import UUID
        # SUPERSEDE: a new decision for the same (approver, target, scope)
        # retires the old one — otherwise a stale 'approved' row keeps the
        # Colyseus gate satisfied after a revoke (caught by e2e test 12).
        db.execute(f"""UPDATE parent_whitelist_approvals
                       SET status = 'revoked', decided_at = now()
                       WHERE approving_child_id = %s AND {target_col} = %s
                         AND scope = %s AND status = 'approved'""",
                   (UUID(req.child_id), UUID(target_val), req.scope))
        rows = db.execute(f"""INSERT INTO parent_whitelist_approvals
            (approving_guardian_id, approving_child_id, {target_col}, scope, status, decided_at)
            VALUES (%s,%s,%s,%s,%s, now()) RETURNING approval_id""",
            (UUID(req.guardian_id), UUID(req.child_id), UUID(target_val), req.scope, req.decision))
    except Exception as e:
        raise HTTPException(400, f"whitelist rejected: {e}")
    return {"approval_id": str(rows[0][0]), "status": req.decision}


class VoiceTokenRequest(BaseModel):
    child_id: str
    room_name: str = Field(min_length=1, max_length=80)

@app.post("/api/voice/token")
def voice_token(req: VoiceTokenRequest) -> dict:
    # gate 1: child must exist
    from uuid import UUID
    row = db.fetch_one("SELECT guardian_id FROM child_profiles WHERE child_id = %s", (UUID(req.child_id),))
    if row is None:
        raise HTTPException(404, "child not found")
    guardian_id = row[0]
    # gate 2: an unexpired, unrevoked grant must exist for (child, room)
    grant = db.fetch_one("""SELECT grant_id FROM livekit_voice_grants
                            WHERE child_id = %s AND room_name = %s
                              AND revoked_at IS NULL AND expires_at > now()
                            ORDER BY created_at DESC LIMIT 1""",
                         (UUID(req.child_id), req.room_name))
    if grant is None:
        raise HTTPException(403, "no valid voice grant for this child/room")
    # mint LiveKit access token (JWT HS256, video grant claim)
    now = int(time.time())
    token = pyjwt.encode({
        "iss": LIVEKIT_API_KEY, "sub": str(UUID(req.child_id)),
        "exp": now + VOICE_GRANT_TTL_S, "nbf": now - 5,
        "name": req.child_id,
        "video": {"roomJoin": True, "room": req.room_name,
                  "canPublish": True, "canSubscribe": True, "canPublishData": True},
    }, LIVEKIT_API_SECRET, algorithm="HS256")
    return {"token": token, "room": req.room_name, "grant_id": str(grant[0]),
            "expires_in": VOICE_GRANT_TTL_S}


class PurchaseRequest(BaseModel):
    child_id: str
    item_key: str

@app.post("/api/store/purchase")
def purchase(req: PurchaseRequest) -> dict:
    item = db.fetch_one("""SELECT item_id, price_coins, is_gameplay_affecting
                           FROM inventory_items WHERE item_key = %s""", (req.item_key,))
    if item is None:
        raise HTTPException(404, "item not found")
    item_id, price, gameplay = item
    if gameplay:
        raise HTTPException(409, "gameplay-affecting items are forbidden by schema CHECK")
    # already owned?
    owned = db.fetch_one("SELECT 1 FROM player_inventory WHERE child_id=%s AND item_id=%s",
                         (UUID(req.child_id), item_id))
    if owned:
        raise HTTPException(409, "already owned")
    try:
        rows = db.execute("""INSERT INTO coin_ledger (child_id, delta, reason, ref_type, ref_id)
                             VALUES (%s, %s, 'cosmetic_purchase', 'inventory_items', %s)
                             RETURNING entry_id, balance_after""",
                          (UUID(req.child_id), -price, item_id))
        entry_id, balance_after = rows[0]
        db.execute("""INSERT INTO player_inventory (child_id, item_id, acquired_via)
                      VALUES (%s, %s, 'parent_gift')""", (UUID(req.child_id), item_id))
    except Exception as e:
        msg = str(e)
        if "negative" in msg or "insufficient" in msg:
            raise HTTPException(402, f"purchase rejected: {msg}")
        raise HTTPException(409, f"purchase rejected: {msg}")
    return {"entry_id": entry_id, "balance_after": balance_after,
            "item_key": req.item_key, "coins_spent": price}


@app.get("/healthz")
def healthz() -> dict:
    return {"ok": True, "torch_free": True}


# ---------------------------------------------------------------------------
# Turf (Phase 1.5 city hub) — grand-tech-auto-sf landmark-claim loop,
# re-authored for parent-gated crews. The Colyseus room calls /internal/turf/claim
# when a child delivers checkmate on a Street Boss table; the /house flag and
# minimap read /api/turf/zone/{zone_id}.
# ---------------------------------------------------------------------------
class TurfClaimRequest(BaseModel):
    zone_id: str
    child_id: str
    table_id: str


@app.post("/internal/turf/claim", dependencies=GUARD)
def turf_claim(req: TurfClaimRequest) -> dict:
    """Flip zone control to the winning child's crew (+10 defense, cap 100)."""
    from uuid import UUID
    rows = db.execute(
        """
        SELECT cm.crew_id, c.crew_name
        FROM crew_memberships cm JOIN crews c ON c.crew_id = cm.crew_id
        WHERE cm.child_id = %s AND cm.member_type = 'child'
        ORDER BY cm.joined_at LIMIT 1
        """,
        (UUID(req.child_id),),
    )
    if not rows:
        raise HTTPException(404, "child has no crew — turf claim requires a crew")
    crew_id, crew_name = rows[0]
    db.execute(
        """
        UPDATE turf_zones
        SET controlling_crew_id = %s,
            defense_rating = LEAST(100, defense_rating + 10),
            updated_at = now()
        WHERE turf_zone_id = %s
        """,
        (crew_id, UUID(req.zone_id)),
    )
    return {"zone_id": req.zone_id, "controlling_crew": crew_name,
            "controlling_crew_id": str(crew_id)}


@app.get("/api/turf/zone/{zone_id}")
def turf_zone(zone_id: str) -> dict:
    """Live turf state for the 3D park flag + GTA radar HUD."""
    from uuid import UUID
    try:
        zid = UUID(zone_id)
    except ValueError:
        raise HTTPException(422, "zone_id must be a UUID")
    rows = db.execute(
        """
        SELECT z.zone_name, z.zone_type, z.grid_x, z.grid_z,
               z.defense_rating, z.controlling_crew_id, c.crew_name
        FROM turf_zones z
        LEFT JOIN crews c ON c.crew_id = z.controlling_crew_id
        WHERE z.turf_zone_id = %s
        """,
        (zid,),
    )
    if not rows:
        raise HTTPException(404, "unknown turf zone")
    zone_name, zone_type, gx, gz, defense, crew_id, crew_name = rows[0]
    return {
        "zone_id": zone_id,
        "zone_name": zone_name,
        "zone_type": zone_type,
        "grid": [gx, gz],
        "defense_rating": defense,
        "controlling_crew_id": str(crew_id) if crew_id else None,
        "controlling_crew": crew_name,
    }


# ---------------------------------------------------------------------------
# Phase 2 — Two-Face UI backend. Every browser call goes through the Next.js
# BFF (same-origin /api/*); every /internal/* call is secret-locked.
# ---------------------------------------------------------------------------

# --- /internal/analyze/move: LIVE ~120ms single-ply classifier --------------
class AnalyzeMoveRequest(BaseModel):
    fen_before: str
    san: str

class AnalyzeMoveResponse(BaseModel):
    classification: Literal["brilliant", "great", "good", "inaccuracy", "mistake", "blunder"]
    centipawn_loss: int
    best_move_san: str
    tip: str

KID_TIPS = {
    "brilliant": "WOW! A brilliant sacrifice — you saw what the engine saw!",
    "great": "Great move! That was one of the best out there.",
    "good": "Good move. Steady and solid!",
    "inaccuracy": "Hmm, there was a slightly sharper try. Keep your pieces safe!",
    "mistake": "Careful — that let the boss fight back. Look for threats first!",
    "blunder": "Oh no — the boss pounces on that! Ask: what is my opponent threatening?",
}

@app.post("/internal/analyze/move", response_model=AnalyzeMoveResponse, dependencies=GUARD)
def analyze_move(req: AnalyzeMoveRequest) -> AnalyzeMoveResponse:
    """Single-ply Stockfish depth-10 evaluation, called by Colyseus right
    after each player move. Latency budget ~120ms (measured in pytest)."""
    try:
        out = classify_single_move(req.fen_before, req.san)
    except ValueError as e:
        raise HTTPException(422, str(e))
    return AnalyzeMoveResponse(classification=out["classification"],
                               centipawn_loss=out["centipawn_loss"],
                               best_move_san=out["best_move_san"],
                               tip=KID_TIPS[out["classification"]])


# --- /internal/game/result: server-authoritative win -> coins ----------------
class GameResultRequest(BaseModel):
    child_id: str
    table_id: str
    pgn: str
    result: Literal["win", "loss", "draw"]
    boss_table: bool = True

BOSS_WIN_COINS = 50

class GameResultResponse(BaseModel):
    game_id: str
    coins_credited: int
    balance_after: int

@app.post("/internal/game/result", response_model=GameResultResponse, dependencies=GUARD)
def game_result(req: GameResultRequest) -> GameResultResponse:
    """Record a finished room game and credit the append-only coin ledger.
    Called by the Colyseus room on checkmate — never by a browser."""
    gid = uuid4()
    cid = UUID(req.child_id)
    db.execute("""INSERT INTO games (game_id, child_id, room_id, pgn, result, opponent_kind)
                  VALUES (%s, %s, %s, %s, %s, 'boss_bot')""",
               (gid, cid, req.table_id, req.pgn, "win" if req.result == "win" else req.result))
    coins = BOSS_WIN_COINS if (req.boss_table and req.result == "win") else 0
    if coins:
        rows = db.execute("""INSERT INTO coin_ledger (child_id, delta, reason, ref_type, ref_id)
                             VALUES (%s, %s, 'boss_raid_cleared', 'games', %s)
                             RETURNING balance_after""", (cid, coins, gid))
        balance_after = rows[0][0]
    else:
        row = db.fetch_one("""SELECT balance_after FROM coin_ledger
                              WHERE child_id = %s ORDER BY entry_id DESC LIMIT 1""", (cid,))
        balance_after = row[0] if row else 0
    return GameResultResponse(game_id=str(gid), coins_credited=coins, balance_after=balance_after)


# --- player + store reads (BFF-proxied) --------------------------------------
@app.get("/api/player/summary")
def player_summary(child_id: str) -> dict:
    """Live coin balance (balance_after chain tail), inventory with equip state,
    and Novice Pass status. Powers the /house HUD coin counter and /locker."""
    try:
        cid = UUID(child_id)
    except ValueError:
        raise HTTPException(422, "child_id must be a UUID")
    if db.fetch_one("SELECT 1 FROM child_profiles WHERE child_id = %s", (cid,)) is None:
        raise HTTPException(404, "child not found")
    bal = db.fetch_one("""SELECT balance_after FROM coin_ledger
                          WHERE child_id = %s ORDER BY entry_id DESC LIMIT 1""", (cid,))
    inventory = db.execute("""SELECT ii.item_key, ii.display_name, ii.category, ii.rarity,
                                      ii.price_coins, ii.asset_uri, pi.equipped_at
                               FROM player_inventory pi
                               JOIN inventory_items ii ON ii.item_id = pi.item_id
                               WHERE pi.child_id = %s ORDER BY ii.category, ii.display_name""", (cid,))
    pass_row = db.fetch_one("""SELECT plan, status, expires_at FROM novice_pass_subscriptions
                               WHERE child_id = %s AND status = 'active' AND expires_at > now()
                               ORDER BY expires_at DESC LIMIT 1""", (cid,))
    return {
        "child_id": child_id,
        "coin_balance": bal[0] if bal else 0,
        "inventory": [
            {"item_key": k, "display_name": n, "category": c, "rarity": r,
             "price_coins": p, "asset_uri": u, "equipped": eq is not None}
            for (k, n, c, r, p, u, eq) in inventory
        ],
        "novice_pass": ({"plan": pass_row[0], "status": pass_row[1],
                         "expires_at": pass_row[2].isoformat()} if pass_row else None),
    }


@app.get("/api/store/items")
def store_items() -> dict:
    """Full cosmetic catalog (is_gameplay_affecting=FALSE is schema-enforced)."""
    rows = db.execute("""SELECT item_key, display_name, category, rarity, price_coins, asset_uri
                         FROM inventory_items ORDER BY price_coins""")
    return {"items": [
        {"item_key": k, "display_name": n, "category": c, "rarity": r,
         "price_coins": p, "asset_uri": u} for (k, n, c, r, p, u) in rows
    ]}


class EquipRequest(BaseModel):
    child_id: str
    item_key: str

@app.post("/api/store/equip")
def store_equip(req: EquipRequest) -> dict:
    """Category-exclusive equip in ONE transaction: equipping an item clears
    equipped_at on every other item of the same category for this child.
    Enforced again by the 003 constraint trigger at the DB level."""
    item = db.fetch_one("SELECT item_id, category FROM inventory_items WHERE item_key = %s",
                        (req.item_key,))
    if item is None:
        raise HTTPException(404, "item not found")
    item_id, _category = item
    cid = UUID(req.child_id)
    owned = db.fetch_one("SELECT holding_id FROM player_inventory WHERE child_id=%s AND item_id=%s",
                         (cid, item_id))
    if owned is None:
        raise HTTPException(409, "item not owned — buy it in the Locker first")
    with db.get_conn() as conn, conn.cursor() as cur:
        cur.execute("""UPDATE player_inventory pi SET equipped_at = NULL
                       FROM inventory_items ii
                       WHERE ii.item_id = pi.item_id AND pi.child_id = %s
                         AND ii.category = (SELECT category FROM inventory_items WHERE item_id = %s)
                         AND pi.item_id <> %s""", (cid, item_id, item_id))
        cur.execute("""UPDATE player_inventory SET equipped_at = now()
                       WHERE child_id = %s AND item_id = %s""", (cid, item_id))
        cur.execute("""SELECT ii.item_key FROM player_inventory pi
                       JOIN inventory_items ii ON ii.item_id = pi.item_id
                       WHERE pi.child_id = %s AND pi.equipped_at IS NOT NULL
                         AND ii.category = (SELECT category FROM inventory_items WHERE item_id = %s)""",
                     (cid, item_id))
        equipped_key = cur.fetchone()[0]
        conn.commit()
    return {"equipped_item_key": equipped_key, "category": _category}


# --- parent reads + voice grant lifecycle -------------------------------------
@app.get("/api/parent/whitelist")
def parent_whitelist_list(child_id: str) -> dict:
    """All whitelist rows THIS child's guardian family granted (pod roster)."""
    try:
        cid = UUID(child_id)
    except ValueError:
        raise HTTPException(422, "child_id must be a UUID")
    rows = db.execute("""SELECT pwa.approval_id, pwa.scope, pwa.status, pwa.decided_at,
                                pwa.whitelisted_child_id, pwa.whitelisted_crew_id,
                                pwa.whitelisted_guardian_coach_id,
                                fc.display_name AS friend_name, cr.crew_name
                         FROM parent_whitelist_approvals pwa
                         LEFT JOIN child_profiles fc ON fc.child_id = pwa.whitelisted_child_id
                         LEFT JOIN crews cr ON cr.crew_id = pwa.whitelisted_crew_id
                         WHERE pwa.approving_child_id = %s
                         ORDER BY pwa.decided_at DESC""", (cid,))
    return {"approvals": [
        {"approval_id": str(a), "scope": s, "status": st, "decided_at": d.isoformat(),
         "target": (fn or cn or (str(g) if g else None))}
        for (a, s, st, d, _fc, _cr, g, fn, cn) in rows
    ]}


class VoiceGrantRequest(BaseModel):
    guardian_id: str
    child_id: str
    room_name: str = Field(min_length=1, max_length=80)
    ttl_minutes: int = Field(ge=1, le=120, default=30)

@app.post("/api/parent/voice-grant")
def voice_grant(req: VoiceGrantRequest) -> dict:
    """Parent mints a time-boxed LiveKit voice grant row (the /api/voice/token
    gate reads these). CHECK forbids pre-expired inserts."""
    from uuid import UUID
    expires = datetime.now(timezone.utc) + timedelta(minutes=req.ttl_minutes)
    try:
        rows = db.execute("""INSERT INTO livekit_voice_grants
                             (child_id, room_name, token_jti, granted_by_guardian_id, expires_at)
                             VALUES (%s, %s, %s, %s, %s) RETURNING grant_id""",
                          (UUID(req.child_id), req.room_name, str(uuid4()),
                           UUID(req.guardian_id), expires))
    except Exception as e:
        raise HTTPException(400, f"voice grant rejected: {e}")
    return {"grant_id": str(rows[0][0]), "expires_at": expires.isoformat(), "ttl_minutes": req.ttl_minutes}


class VoiceRevokeRequest(BaseModel):
    grant_id: str

@app.post("/api/parent/voice-grant/revoke")
def voice_grant_revoke(req: VoiceRevokeRequest) -> dict:
    from uuid import UUID
    try:
        rows = db.execute("""UPDATE livekit_voice_grants SET revoked_at = now()
                             WHERE grant_id = %s AND revoked_at IS NULL RETURNING grant_id""",
                          (UUID(req.grant_id),))
    except Exception as e:
        raise HTTPException(400, f"revoke rejected: {e}")
    if not rows:
        raise HTTPException(404, "grant not found or already revoked")
    return {"grant_id": req.grant_id, "revoked": True}


@app.get("/api/parent/digest")
def parent_digest(child_id: str) -> dict:
    """Weekly Parent Telemetry Digest (ParentDigestRow): this ISO-week vs the
    prior week, aggregated straight from the authoritative tables."""
    try:
        cid = UUID(child_id)
    except ValueError:
        raise HTTPException(422, "child_id must be a UUID")
    if db.fetch_one("SELECT 1 FROM child_profiles WHERE child_id = %s", (cid,)) is None:
        raise HTTPException(404, "child not found")

    def _window(days_back_end: int, days_back_start: int) -> tuple:
        row = db.fetch_one("""
            SELECT
              (SELECT COUNT(*) FROM games g
                WHERE g.child_id = %s AND g.played_at >= now() - make_interval(days => %s)
                  AND g.played_at <  now() - make_interval(days => %s)),
            (SELECT COUNT(*) FROM boss_quests q
                WHERE q.child_id = %s AND q.status = 'won'
                  AND q.created_at >= now() - make_interval(days => %s)
                  AND q.created_at <  now() - make_interval(days => %s)),
            (SELECT COALESCE(SUM(delta), 0) FROM coin_ledger cl
                WHERE cl.child_id = %s AND cl.delta > 0
                  AND cl.created_at >= now() - make_interval(days => %s)
                  AND cl.created_at <  now() - make_interval(days => %s)),
            (SELECT COALESCE(SUM(-delta), 0) FROM coin_ledger cl
                WHERE cl.child_id = %s AND cl.delta < 0
                  AND cl.created_at >= now() - make_interval(days => %s)
                  AND cl.created_at <  now() - make_interval(days => %s))
        """, (cid, days_back_end, days_back_start, cid, days_back_end, days_back_start,
              cid, days_back_end, days_back_start, cid, days_back_end, days_back_start))
        return row

    cur = _window(7, 0)      # last 7 days
    prev = _window(14, 7)    # the 7 days before that
    games_played, quests_cleared, coins_earned, coins_spent = cur
    motif_row = db.fetch_one("""
        SELECT motif, COUNT(*) AS n FROM blunder_telemetry
        WHERE child_id = %s AND analyzed_at >= now() - interval '7 days'
        GROUP BY motif ORDER BY n DESC, motif LIMIT 1
    """, (cid,))
    motif_prev_row = db.fetch_one("""
        SELECT COUNT(*) FROM blunder_telemetry
        WHERE child_id = %s AND motif = %s
          AND analyzed_at >= now() - interval '14 days'
          AND analyzed_at <  now() - interval '7 days'
    """, (cid, motif_row[0] if motif_row else ""))
    top_motif = motif_row[0] if motif_row else None
    top_count = int(motif_row[1]) if motif_row else 0
    prev_count = int(motif_prev_row[0]) if motif_prev_row else 0
    # Phase 4A: linked USCF rating + affiliate surfaced honestly (or null).
    uscf = db.fetch_one("""SELECT uscf_id, ratings, affiliate_name, source_status, last_synced_at
                           FROM guardian_uscf_ratings
                           WHERE guardian_id = (SELECT guardian_id FROM child_profiles
                                                WHERE child_id = %s)""", (cid,))
    lichess = db.fetch_one("""SELECT lichess_username, quest_seed, last_synced_at
                              FROM guardian_lichess_links
                              WHERE guardian_id = (SELECT guardian_id FROM child_profiles
                                                   WHERE child_id = %s)""", (cid,))
    uscf_row = None
    if uscf:
        regular = next((r for r in (uscf[1] or []) if r.get("system") == "Regular"), None)
        uscf_row = {
            "uscf_id": uscf[0],
            "rating": regular["rating"] if regular else None,
            "rating_label": regular["label"] if regular else None,
            "thin_sample": regular["thin_sample"] if regular else None,
            "affiliate_name": uscf[2],
            "source_status": uscf[3],
            "blocked_pending_uschess_api_key": uscf[3] == "dry_run",
            "last_synced_at": uscf[4].isoformat(),
        }
    return {
        "child_id": child_id,
        "window_days": 7,
        "games_played": int(games_played),
        "quests_cleared": int(quests_cleared),
        "top_blunder_motif": top_motif,
        "top_motif_count": top_count,
        "motif_delta_vs_last_week": top_count - prev_count,
        "coins_earned": int(coins_earned),
        "coins_spent": int(coins_spent),
        "uscf": uscf_row,
        "lichess_link": ({"username": lichess[0],
                          "quest": (lichess[1] or {}).get("quest"),
                          "last_synced_at": lichess[2].isoformat()} if lichess else None),
    }


# --- Phase 4A: CC0 Lichess puzzles --------------------------------------------
#
# Format (official Lichess puzzle database): the stored FEN is BEFORE the
# opponent's blunder; setup_move_uci = Moves[0] is auto-played server-side
# before the kid ever sees the board; solution_uci = Moves[1:] alternates
# kid / opponent / kid. Any legal checkmate wins a mateIn1 puzzle (Lichess
# rule), everything else must match the stored line move-for-move.

PUZZLE_THEMES = ("fork", "pin", "skewer", "backRankMate", "hangingPiece", "mateIn1", "mateIn2")
PUZZLE_COIN_AWARD = 10


def _apply_setup(fen_before: str, setup_move_uci: str):
    board = chess.Board(fen_before)
    setup = chess.Move.from_uci(setup_move_uci)
    if setup not in board.legal_moves:
        raise HTTPException(500, "stored setup move is illegal — puzzle slice corrupted")
    board.push(setup)
    return board


@app.get("/api/puzzles/next")
def puzzle_next(child_id: str, theme: str | None = None) -> dict:
    """Next unsolved puzzle for this child, FEN *after* the setup move is applied."""
    try:
        cid = UUID(child_id)
    except ValueError:
        raise HTTPException(422, "child_id must be a UUID")
    if db.fetch_one("SELECT 1 FROM child_profiles WHERE child_id = %s", (cid,)) is None:
        raise HTTPException(404, "child not found")
    if theme is not None and theme not in PUZZLE_THEMES:
        raise HTTPException(422, f"theme must be one of {PUZZLE_THEMES}")
    # child level: mean rating of solved puzzles so far, else 600
    lvl = db.fetch_one("""SELECT COALESCE(ROUND(AVG(p.rating)), 600) FROM puzzle_solves s
                          JOIN puzzles p ON p.puzzle_id = s.puzzle_id WHERE s.child_id = %s""", (cid,))[0]
    params: list = [cid]
    theme_sql = ""
    if theme:
        theme_sql = "AND p.themes @> ARRAY[%s]"
        params.append(theme)
    row = db.fetch_one(f"""SELECT p.puzzle_id, p.fen_before, p.setup_move_uci, p.solution_uci,
                                  p.rating, p.themes
                           FROM puzzles p
                           WHERE NOT EXISTS (SELECT 1 FROM puzzle_solves s
                                             WHERE s.child_id = %s AND s.puzzle_id = p.puzzle_id)
                                 {theme_sql}
                           ORDER BY abs(p.rating - {int(lvl)}) LIMIT 1""", tuple(params))
    if row is None:
        raise HTTPException(404, "no unsolved puzzles left for this child" + (f" in theme {theme}" if theme else ""))
    puzzle_id, fen_before, setup_uci, solution, rating, themes = row
    board = _apply_setup(fen_before, setup_uci)
    return {
        "puzzle_id": puzzle_id,
        "fen": board.fen(),
        "fen_before": fen_before,
        "setup_move_uci": setup_uci,
        # client-visible so the UI can play the opponent's reply between kid
        # moves; the coin award is validated server-side in /solve regardless.
        "solution_uci": list(solution),
        "rating": int(rating),
        "themes": list(themes),
        "coins_on_solve": PUZZLE_COIN_AWARD,
    }


class PuzzleSolveRequest(BaseModel):
    child_id: str
    puzzle_id: str
    moves: list[str] = Field(min_length=1)


@app.post("/api/puzzles/solve")
def puzzle_solve(req: PuzzleSolveRequest) -> dict:
    """Validate the FULL line (kid moves only, opponent replies auto-applied),
    then award +10 coins first-solve-only through the append-only coin ledger."""
    try:
        cid = UUID(req.child_id)
    except ValueError:
        raise HTTPException(422, "child_id must be a UUID")
    row = db.fetch_one("""SELECT fen_before, setup_move_uci, solution_uci, themes
                          FROM puzzles WHERE puzzle_id = %s""", (req.puzzle_id,))
    if row is None:
        raise HTTPException(404, "puzzle not found")
    fen_before, setup_uci, solution, themes = row
    solution = list(solution)
    themes = list(themes)

    board = _apply_setup(fen_before, setup_uci)
    kid_moves = solution[0::2]  # kid plays every other move of the line

    def _parse(ply_board: chess.Board, mv: str) -> chess.Move:
        try:
            return ply_board.parse_san(mv)  # accepts SAN or (in 1.11+) UCI via parse_san? no:
        except Exception:
            pass
        try:
            m = chess.Move.from_uci(mv)
            if m in ply_board.legal_moves:
                return m
        except ValueError:
            pass
        raise HTTPException(400, f"illegal move {mv!r}")

    if len(req.moves) != len(kid_moves):
        raise HTTPException(400, f"expected {len(kid_moves)} kid move(s), got {len(req.moves)}")

    kid_idx = 0
    for ply, sol_mv in enumerate(solution):
        if ply % 2 == 0:  # kid's ply
            kid_move = _parse(board, req.moves[kid_idx])
            expected = sol_mv
            if kid_move.uci() != expected:
                board.push(kid_move)  # keep board coherent for the error check below
                if themes and "mateIn1" in themes and board.is_checkmate():
                    pass  # any legal checkmate wins a mateIn1 puzzle (Lichess rule)
                else:
                    raise HTTPException(400, f"move {kid_idx + 1} does not solve the puzzle")
            else:
                board.push(kid_move)
            kid_idx += 1
        else:            # opponent's reply
            if sol_mv not in [m.uci() for m in board.legal_moves]:
                raise HTTPException(500, "stored opponent reply is illegal — slice corrupted")
            board.push(chess.Move.from_uci(sol_mv))

    with db.get_conn() as conn, conn.cursor() as cur:
        cur.execute("""INSERT INTO puzzle_solves (child_id, puzzle_id, coins_awarded)
                       VALUES (%s, %s, %s) ON CONFLICT (child_id, puzzle_id) DO NOTHING""",
                    (cid, req.puzzle_id, PUZZLE_COIN_AWARD))
        awarded = cur.rowcount == 1
        if awarded:
            cur.execute("""SELECT balance_after FROM coin_ledger
                           WHERE child_id = %s ORDER BY entry_id DESC LIMIT 1""", (cid,))
            prev_balance = cur.fetchone()
            cur.execute("""INSERT INTO coin_ledger (child_id, delta, reason, ref_type, ref_id)
                           VALUES (%s, %s, 'puzzle_solved', 'puzzle', NULL)""", (cid, PUZZLE_COIN_AWARD))
        conn.commit()
    return {"solved": True, "coins_awarded": PUZZLE_COIN_AWARD if awarded else 0,
            "already_solved": not awarded}


# --- Phase 4A: US Chess ratings + Lichess quest seed ---------------------------
from ratings_adapter import fetch_member as _uscf_fetch_member  # noqa: E402
import urllib.request as _ur  # noqa: E402
import urllib.error as _ue  # noqa: E402
import re as _re  # noqa: E402

LICHESS_SITE = "https://lichess.org"
LICHESS_UA = os.environ.get("NOVICE_CONTACT_UA",
                            "Novice-Family-Chess/0.1 (read-only public import; contact: support@novice.example)")


class UscfLinkRequest(BaseModel):
    guardian_id: str
    uscf_id: str = Field(pattern=r"^\d{4,10}$")   # USCF ids are numeric
    consent: bool = False                          # parent consent is mandatory


@app.post("/api/parent/uscf/link")
def uscf_link(req: UscfLinkRequest) -> dict:
    """Single parent-consented USCF lookup + cache. Stores ONLY uscf_id,
    per-system ratings, affiliate name and sync metadata."""
    if not req.consent:
        raise HTTPException(422, "parent consent is required for a USCF lookup")
    try:
        gid = UUID(req.guardian_id)
    except ValueError:
        raise HTTPException(422, "guardian_id must be a UUID")
    if db.fetch_one("SELECT 1 FROM guardians WHERE guardian_id = %s", (gid,)) is None:
        raise HTTPException(404, "guardian not found")
    try:
        rec = _uscf_fetch_member(req.uscf_id)
    except Exception as exc:  # network/API error -> surfaced, never a silent stub
        rec = {"uscf_id": req.uscf_id, "ratings": [], "affiliate_name": None,
               "source_status": "error", "error": str(exc),
               "last_synced_at": datetime.now(timezone.utc).isoformat()}
    db.execute("""INSERT INTO guardian_uscf_ratings
                      (guardian_id, uscf_id, ratings, affiliate_name, source_status, last_synced_at)
                  VALUES (%s, %s, %s, %s, %s, now())
                  ON CONFLICT (guardian_id) DO UPDATE SET
                      uscf_id = EXCLUDED.uscf_id, ratings = EXCLUDED.ratings,
                      affiliate_name = EXCLUDED.affiliate_name,
                      source_status = EXCLUDED.source_status, last_synced_at = now()""",
               (gid, rec["uscf_id"], Jsonb(rec["ratings"]), rec.get("affiliate_name"),
                rec["source_status"]))
    return {"source_status": rec["source_status"],
            "blocked_pending_uschess_api_key": rec.get("blocked_pending_uschess_api_key", False),
            "ratings": rec["ratings"], "affiliate_name": rec.get("affiliate_name"),
            "last_synced_at": rec["last_synced_at"]}


@app.get("/api/parent/uscf/link")
def uscf_get(guardian_id: str) -> dict:
    """Cached USCF row (read-only; no network)."""
    try:
        gid = UUID(guardian_id)
    except ValueError:
        raise HTTPException(422, "guardian_id must be a UUID")
    row = db.fetch_one("""SELECT uscf_id, ratings, affiliate_name, source_status, last_synced_at
                          FROM guardian_uscf_ratings WHERE guardian_id = %s""", (gid,))
    if row is None:
        raise HTTPException(404, "no USCF link for this guardian")
    return {"uscf_id": row[0], "ratings": row[1], "affiliate_name": row[2],
            "source_status": row[3],
            "blocked_pending_uschess_api_key": row[3] == "dry_run",
            "last_synced_at": row[4].isoformat()}


class LichessImportRequest(BaseModel):
    guardian_id: str
    child_id: str
    username: str = Field(min_length=3, max_length=30, pattern=r"^[A-Za-z0-9_-]+$")


@app.post("/api/parent/lichess/import")
def lichess_import(req: LichessImportRequest) -> dict:
    """POST (never GET — no state mutation on GET). Read-only import of a
    parent-provided Lichess username's PUBLIC data to seed the child's first
    Fork Wraith quest. Zero scraping: official public API, explicit contact
    User-Agent, ETag-cached, offline-safe timeout."""
    try:
        gid = UUID(req.guardian_id)
        cid = UUID(req.child_id)
    except ValueError:
        raise HTTPException(422, "ids must be UUIDs")
    if db.fetch_one("""SELECT 1 FROM child_profiles WHERE child_id = %s
                       AND guardian_id = %s""", (cid, gid)) is None:
        raise HTTPException(404, "child not linked to this guardian")
    existing = db.fetch_one("""SELECT etag, quest_seed FROM guardian_lichess_links
                               WHERE guardian_id = %s""", (gid,))
    headers = {"User-Agent": LICHESS_UA, "Accept": "application/json"}
    if existing and existing[0]:
        headers["If-None-Match"] = existing[0]
    try:
        http_req = _ur.Request(f"{LICHESS_SITE}/api/user/{req.username}/current-games",
                               headers=headers)
        with _ur.urlopen(http_req, timeout=8) as resp:  # nosec B310 - official https API, read-only
            etag = resp.headers.get("ETag")
            payload = json.loads(resp.read().decode("utf-8"))
            fresh = True
    except _ue.HTTPError as exc:
        if exc.code == 304 and existing:
            etag, payload, fresh = existing[0], existing[1], False
        elif exc.code == 404:
            raise HTTPException(404, "lichess username not found")
        else:
            raise HTTPException(502, f"lichess API error {exc.code}")
    except (_ur.URLError, TimeoutError, OSError):
        # offline-safe: keep any cached seed, else fail loudly (never a silent stub)
        if existing and existing[1]:
            etag, payload, fresh = existing[0], existing[1], False
        else:
            raise HTTPException(503, "lichess unreachable and no cached seed yet")

    if fresh:
        games = payload if isinstance(payload, list) else []
        quest_seed = {
            "username": req.username,
            "public_games_sampled": len(games),
            "openings": [g.get("opening", {}).get("name") for g in games[:10]
                         if isinstance(g, dict) and g.get("opening")],
            "results": ["win" if (g.get("player") or {}).get("winner") else
                        ("draw" if g.get("status") == "draw" else "loss")
                        for g in games[:10] if isinstance(g, dict)],
            "quest": "first_fork_wraith",
        }
        db.execute("""INSERT INTO guardian_lichess_links
                          (guardian_id, lichess_username, quest_seed, etag, last_synced_at)
                      VALUES (%s, %s, %s, %s, now())
                      ON CONFLICT (guardian_id) DO UPDATE SET
                          lichess_username = EXCLUDED.lichess_username,
                          quest_seed = EXCLUDED.quest_seed, etag = EXCLUDED.etag,
                          last_synced_at = now()""",
                   (gid, req.username, Jsonb(quest_seed), etag))
    else:
        quest_seed = existing[1]
    return {"imported": fresh, "quest_seed": quest_seed}


# --- Phase 4B: Mistake-to-Mastery + missions + grounded cached LLM coaching ----
from mastery import router as mastery_router  # noqa: E402
from missions import router as missions_router  # noqa: E402
from coach import router as coach_router  # noqa: E402

app.include_router(mastery_router)
app.include_router(missions_router)
app.include_router(coach_router)

# --- Phase 5A: city missions (real DOE school campuses, /city world) -----------
from city_missions import router as city_missions_router  # noqa: E402

app.include_router(city_missions_router)


@app.get("/internal/missions/run/{run_id}", dependencies=GUARD)
def mission_run_diagnostics(run_id: str) -> dict:
    from missions import mission_run_content
    return mission_run_content(run_id)
