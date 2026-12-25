"""missions.py — Phase 4B server-authoritative mission modes.

Vault Heist: 5-puzzle ticking clock (server-side deadline_at), 3 strikes,
coin payout scaled by remaining strikes.
Catch the Trap: chess-coach MIT traps, engine-verified at seed time — the
kid watches the opponent walk into the trap (lead-in + bait moves auto-played
server-side), then must land the punish move live.
"""
from __future__ import annotations

import json
import os
from datetime import datetime, timedelta, timezone
from uuid import UUID, uuid4

import chess
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

import db
from psycopg.types.json import Jsonb

router = APIRouter()

VAULT_PUZZLES = 5
VAULT_SECONDS_PER_PUZZLE = 90
VAULT_MAX_STRIKES = 3
VAULT_COIN_BASE = 50
VAULT_COIN_PER_STRIKE = 10
TRAP_COINS = 40
# Story Raid card facts, mirrored from their single sources of truth (pytest
# asserts these stay equal): main.BOSS_WIN_COINS and ChessHouseRoom botElo.
STORY_RAID_COINS = 50
STORY_RAID_ELO = 800
STORY_RAID_TABLE = "boss-fork-wraith"

TRAPS_SEED = os.environ.get(
    "TRAPS_VERIFIED_JSON",
    os.path.join(os.path.dirname(__file__), "..", "..", "db", "seed", "traps_verified.json"))


def _child(child_id: str) -> UUID:
    try:
        cid = UUID(child_id)
    except ValueError:
        raise HTTPException(422, "child_id must be a UUID")
    if db.fetch_one("SELECT 1 FROM child_profiles WHERE child_id = %s", (cid,)) is None:
        raise HTTPException(404, "child not found")
    return cid


def _award(conn, cid: UUID, delta: int, reason: str, ref_id: UUID | None) -> None:
    cur = conn.cursor()
    cur.execute("""SELECT COALESCE(MAX(balance_after), 0) FROM coin_ledger WHERE child_id = %s""", (cid,))
    bal = cur.fetchone()[0]
    cur.execute("""INSERT INTO coin_ledger (child_id, delta, reason, ref_type, ref_id, balance_after)
                   VALUES (%s, %s, %s, 'mission', %s, %s)""", (cid, delta, reason, ref_id, bal + delta))


# --- Vault Heist ---------------------------------------------------------------

class VaultStartRequest(BaseModel):
    child_id: str

class VaultMoveRequest(BaseModel):
    run_id: str
    move_uci: str = Field(min_length=4, max_length=6)


@router.post("/api/missions/vault-heist/start")
def vault_start(req: VaultStartRequest) -> dict:
    cid = _child(req.child_id)
    with db.get_conn() as conn, conn.cursor() as cur:
        cur.execute("""SELECT COALESCE(ROUND(AVG(p.rating)), 600) FROM puzzle_solves s
                       JOIN puzzles p ON p.puzzle_id = s.puzzle_id WHERE s.child_id = %s""", (cid,))
        lvl = cur.fetchone()[0]
        cur.execute("""SELECT puzzle_id, fen_before, setup_move_uci, solution_uci, themes
                       FROM puzzles WHERE NOT EXISTS (
                           SELECT 1 FROM puzzle_solves s
                           WHERE s.child_id = %s AND s.puzzle_id = puzzles.puzzle_id)
                       ORDER BY abs(rating - %s) LIMIT %s""", (cid, int(lvl), VAULT_PUZZLES))
        rows = cur.fetchall()
        if len(rows) < VAULT_PUZZLES:
            raise HTTPException(404, f"need {VAULT_PUZZLES} unsolved puzzles, found {len(rows)}")
        run_id = uuid4()
        deadline = datetime.now(timezone.utc) + timedelta(seconds=VAULT_SECONDS_PER_PUZZLE * VAULT_PUZZLES)
        content = [{"puzzle_id": str(r[0]), "fen_before": r[1], "setup_move_uci": r[2],
                    "solution_uci": list(r[3]), "themes": list(r[4])} for r in rows]
        cur.execute("""INSERT INTO mission_runs (run_id, child_id, mission_kind, content, deadline_at)
                       VALUES (%s, %s, 'vault_heist', %s, %s)""",
                    (run_id, cid, Jsonb(content), deadline))
        conn.commit()
        return {"run_id": str(run_id), "n_puzzles": VAULT_PUZZLES,
                "deadline_at": deadline.isoformat(),
                "max_strikes": VAULT_MAX_STRIKES,
                "puzzle_index": 0, "strikes": 0, "streak": 0,
                "bounty": _bounty(0),
                "server_now": datetime.now(timezone.utc).isoformat(),
                "first_puzzle": _vault_puzzle_view(content[0])}


def _vault_puzzle_view(p: dict) -> dict:
    board = chess.Board(p["fen_before"])
    setup = chess.Move.from_uci(p["setup_move_uci"])
    board.push(setup)
    return {"fen": board.fen(), "setup_move_uci": p["setup_move_uci"],
            "themes": p["themes"]}


def _bounty(strikes: int) -> int:
    """Coins a win would pay RIGHT NOW (the real payout rule, not a display guess)."""
    return max(0, VAULT_COIN_BASE - VAULT_COIN_PER_STRIKE * strikes)


def _load_run(cur, run_id, kind) -> tuple:
    cur.execute("""SELECT child_id, status, content, cursor, strikes, deadline_at
                   FROM mission_runs WHERE run_id = %s AND mission_kind = %s""", (run_id, kind))
    row = cur.fetchone()
    if row is None:
        raise HTTPException(404, "mission run not found")
    return row


@router.get("/internal/missions/run/{run_id}")
def mission_run_content(run_id: str) -> dict:
    """INTERNAL (guarded in main.py): run content for e2e/diagnostics — never
    client-facing (solution lines stay server-authoritative)."""
    try:
        run_uuid = UUID(run_id)
    except ValueError:
        raise HTTPException(422, "run_id must be a UUID")
    with db.get_conn() as conn, conn.cursor() as cur:
        row = _load_run(cur, run_uuid, "vault_heist")
        cid, status, content, cursor, strikes, deadline = row
        return {"run_id": run_id, "status": status, "content": content,
                "cursor": cursor, "strikes": strikes}


@router.post("/api/missions/vault-heist/move")
def vault_move(req: VaultMoveRequest) -> dict:
    try:
        run_uuid = UUID(req.run_id)
    except ValueError:
        raise HTTPException(422, "run_id must be a UUID")
    with db.get_conn() as conn, conn.cursor() as cur:
        cid, status, content, cursor, strikes, deadline = _load_run(cur, run_uuid, "vault_heist")
        if status != "active":
            raise HTTPException(400, f"mission already {status}")
        now = datetime.now(timezone.utc)
        if deadline is not None and now > deadline:
            cur.execute("""UPDATE mission_runs SET status='expired', finished_at=now()
                           WHERE run_id = %s""", (run_uuid,))
            conn.commit()
            return {"status": "expired", "reason": "clock ran out", "coins_awarded": 0}
        puzzle = content[cursor]
        solution = puzzle["solution_uci"]
        board = chess.Board(puzzle["fen_before"])
        board.push(chess.Move.from_uci(puzzle["setup_move_uci"]))
        kid_moves = solution[0::2]
        mv = chess.Move.from_uci(req.move_uci)  # raises ValueError -> 422? wrap:
        if mv not in board.legal_moves:
            raise HTTPException(400, f"illegal move {req.move_uci!r}")
        expected = kid_moves[0]
        solved_line = mv.uci() == expected
        if solved_line:
            # play the kid's move + stored opponent replies to keep coherence
            board.push(mv)
            for ply in range(1, len(solution)):
                board.push(chess.Move.from_uci(solution[ply]))
            cursor += 1
            cur.execute("""UPDATE mission_runs SET streak = streak + 1,
                           best_streak = GREATEST(best_streak, streak + 1)
                           WHERE run_id=%s RETURNING streak, best_streak""", (run_uuid,))
            streak, best_streak = cur.fetchone()
            if cursor >= len(content):
                coins = _bounty(strikes)
                _award(conn, cid, coins, "mission_reward", run_uuid)
                cur.execute("""UPDATE mission_runs SET status='won', cursor=%s,
                               finished_at=now(), coins_awarded=%s WHERE run_id=%s""",
                            (cursor, coins, run_uuid))
                conn.commit()
                return {"status": "won", "solved": True, "coins_awarded": coins,
                        "strikes": strikes, "puzzle_index": cursor, "streak": streak,
                        "best_streak": best_streak, "bounty": coins}
            cur.execute("""UPDATE mission_runs SET cursor=%s WHERE run_id=%s""", (cursor, run_uuid))
            conn.commit()
            return {"status": "active", "solved": True, "puzzle_index": cursor,
                    "strikes": strikes, "streak": streak, "best_streak": best_streak,
                    "bounty": _bounty(strikes),
                    "next_puzzle": _vault_puzzle_view(content[cursor])}
        # wrong move -> a strike, and the kid retries the SAME puzzle
        strikes += 1
        if strikes >= VAULT_MAX_STRIKES:
            cur.execute("""UPDATE mission_runs SET status='lost', strikes=%s, streak=0,
                           finished_at=now() WHERE run_id=%s""", (strikes, run_uuid))
            conn.commit()
            return {"status": "lost", "solved": False, "strikes": strikes,
                    "coins_awarded": 0, "puzzle_index": cursor, "streak": 0, "bounty": 0}
        cur.execute("""UPDATE mission_runs SET strikes=%s, streak=0 WHERE run_id=%s""", (strikes, run_uuid))
        conn.commit()
        return {"status": "active", "solved": False, "strikes": strikes,
                "strikes_left": VAULT_MAX_STRIKES - strikes,
                "puzzle_index": cursor, "streak": 0, "bounty": _bounty(strikes)}


# --- Catch the Trap ------------------------------------------------------------

def _traps() -> list[dict]:
    if not os.path.exists(TRAPS_SEED):
        raise HTTPException(503, "traps not yet engine-verified — run scripts/verify_traps.py")
    with open(TRAPS_SEED) as f:
        data = json.load(f)
    if not data:
        raise HTTPException(503, "no verified traps available")
    return data


class TrapStartRequest(BaseModel):
    child_id: str

class TrapAnswerRequest(BaseModel):
    run_id: str
    move_uci: str = Field(min_length=4, max_length=6)


@router.post("/api/missions/catch-the-trap/start")
def trap_start(req: TrapStartRequest) -> dict:
    cid = _child(req.child_id)
    traps = _traps()
    trap = traps[int(datetime.now().timestamp()) % len(traps)]  # rotate deterministically per run
    run_id = uuid4()
    content = {"trap_id": trap["trap_id"], "name": trap["name"],
               "punish_uci": trap["punish_uci"],
               "board_fen": trap["punish_fen"],  # position AFTER watch phase
               "watch_san": trap["watch_san"],   # moves played in the watch phase
               "watch_uci": trap["watch_uci"]}
    with db.get_conn() as conn, conn.cursor() as cur:
        cur.execute("""INSERT INTO mission_runs (run_id, child_id, mission_kind, content)
                       VALUES (%s, %s, 'catch_the_trap', %s)""",
                    (run_id, cid, Jsonb(content)))
        conn.commit()
    return {"run_id": str(run_id), "trap_name": trap["name"],
            "watch_san": trap["watch_san"], "watch_uci": trap["watch_uci"],
            "board_fen": trap["punish_fen"],   # watch phase replays client-side, ends here
            "engine_note": trap.get("engine_note", "")}


@router.post("/api/missions/catch-the-trap/answer")
def trap_answer(req: TrapAnswerRequest) -> dict:
    try:
        run_uuid = UUID(req.run_id)
    except ValueError:
        raise HTTPException(422, "run_id must be a UUID")
    with db.get_conn() as conn, conn.cursor() as cur:
        cid, status, content, cursor, strikes, deadline = _load_run(cur, run_uuid, "catch_the_trap")
        if status != "active":
            raise HTTPException(400, f"mission already {status}")
        board = chess.Board(content["board_fen"])
        try:
            mv = chess.Move.from_uci(req.move_uci)
        except ValueError:
            raise HTTPException(400, f"illegal move {req.move_uci!r}")
        if mv not in board.legal_moves:
            raise HTTPException(400, f"illegal move {req.move_uci!r}")
        correct = mv.uci() == content["punish_uci"]
        coins = TRAP_COINS if correct else 0
        cur.execute("""UPDATE mission_runs SET status=%s, finished_at=now(),
                       coins_awarded=%s WHERE run_id=%s""",
                    ("won" if correct else "lost", coins, run_uuid))
        if correct:
            _award(conn, cid, coins, "mission_reward", run_uuid)
        conn.commit()
        return {"status": "won" if correct else "lost",
                "punish_uci": content["punish_uci"],
                "trap_name": content["name"], "coins_awarded": coins}


# --- Heist Hub (Phase 4C) --------------------------------------------------------

@router.get("/api/missions/hub")
def missions_hub(child_id: str) -> dict:
    """Mission cards built ONLY from real tables (games, mission_runs,
    blunder_cards). A field the kid has no data for is null -> the UI shows
    an em dash; progress is never invented."""
    from mastery import MASTERY_BONUS_COINS  # local import: avoid router import cycles
    cid = _child(child_id)
    n_traps = len(_traps())
    with db.get_conn() as conn, conn.cursor() as cur:
        cur.execute("""SELECT COUNT(*), COUNT(*) FILTER (WHERE result = 'win')
                       FROM games WHERE child_id = %s AND room_id = %s""", (cid, STORY_RAID_TABLE))
        raid_games, raid_wins = cur.fetchone()
        cur.execute("""SELECT COUNT(*), COUNT(*) FILTER (WHERE status = 'won'),
                              MIN(strikes) FILTER (WHERE status = 'won'), MAX(best_streak),
                              COUNT(*) FILTER (WHERE status = 'active' AND deadline_at > now())
                       FROM mission_runs WHERE child_id = %s AND mission_kind = 'vault_heist'""", (cid,))
        v_runs, v_wins, v_best_strikes, v_best_streak, v_live = cur.fetchone()
        cur.execute("""SELECT COUNT(*), COUNT(DISTINCT content->>'trap_id') FILTER (WHERE status = 'won')
                       FROM mission_runs WHERE child_id = %s AND mission_kind = 'catch_the_trap'""", (cid,))
        t_runs, t_reversed = cur.fetchone()
        cur.execute("""SELECT COUNT(*), COUNT(*) FILTER (WHERE mastered),
                              COUNT(*) FILTER (WHERE NOT mastered AND due_at <= now())
                       FROM blunder_cards WHERE child_id = %s""", (cid,))
        c_total, c_mastered, c_due = cur.fetchone()

    vault_stars = None if not v_wins else max(1, VAULT_MAX_STRIKES - int(v_best_strikes))
    cards = [
        {"key": "story_raid", "title": "Story Raid: Fork Wraith", "rarity": "legendary",
         "zone": "Washington Square", "target_elo": STORY_RAID_ELO, "bounty": STORY_RAID_COINS,
         "played": raid_games, "wins": raid_wins,
         "stars": min(3, raid_wins) if raid_games else None,
         "status": ("beaten" if raid_wins else "open") if raid_games else "new",
         "status_text": (f"Beaten x{raid_wins}" if raid_wins else f"{raid_games} tries, not beaten yet")
                        if raid_games else "Not raided yet"},
        {"key": "vault_heist", "title": "Vault Heist", "rarity": "epic",
         "bounty": VAULT_COIN_BASE, "played": v_runs, "wins": v_wins,
         "best_strikes": v_best_strikes, "best_streak": v_best_streak if v_runs else None,
         "stars": vault_stars,
         "status": "live" if v_live else (("cracked" if v_wins else "open") if v_runs else "new"),
         "status_text": ("Heist in progress" if v_live else
                         (f"Cracked x{v_wins}, best {v_best_strikes} strike{'s' if v_best_strikes != 1 else ''}"
                          if v_wins else f"{v_runs} tries, never cracked") if v_runs else "Never attempted")},
        {"key": "catch_the_trap", "title": "Catch the Trap", "rarity": "rare",
         "bounty": TRAP_COINS, "played": t_runs, "reversed": t_reversed, "total_traps": n_traps,
         "stars": min(3, t_reversed) if t_runs else None,
         "status": ("complete" if t_reversed >= n_traps else "open") if t_runs else "new",
         "status_text": f"{t_reversed}/{n_traps} traps reversed" if t_runs else "No traps caught yet"},
        {"key": "comeback_dojo", "title": "Comeback Dojo", "rarity": "common",
         "bounty": MASTERY_BONUS_COINS, "cards": c_total, "mastered": c_mastered, "due": c_due,
         "stars": min(3, c_mastered) if c_total else None,
         "status": ("due" if c_due else "clear") if c_total else "empty",
         "status_text": (f"{c_due} mistake{'s' if c_due != 1 else ''} due now" if c_due
                         else f"All caught up ({c_mastered} mastered)") if c_total
                        else "No mistakes saved yet"},
    ]
    return {"child_id": str(cid), "cards": cards}
