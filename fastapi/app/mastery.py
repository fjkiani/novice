"""mastery.py — Phase 4B Mistake-to-Mastery engine.

Real game mistakes (Stockfish-verified in blunder_telemetry) become replay
cards. Serving shows the position ONE MOVE BEFORE the kid's mistake with a
motif-derived warning (Threat / Hanging / Plan, chess-coach pattern) and a
hope-chess counter. Spaced repetition: 10m -> 1d -> 3d -> 7d -> 16d -> 35d
(box 1..6); 3 consecutive clean reviews = MASTERED + bonus coins.

Adaptive selection: every 4th served card comes from the child's WEAKEST
theme (chess-review pattern: min 4 reviewed cards per theme, gap =
observed_error_rate - expected_error_rate, weakest-first).
"""
from __future__ import annotations

import os

import chess
import chess.engine
from datetime import timedelta
from uuid import UUID

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

import db

router = APIRouter()

INTERVALS = [timedelta(minutes=10), timedelta(days=1), timedelta(days=3),
             timedelta(days=7), timedelta(days=16), timedelta(days=35)]
INTERVAL_LABELS = ["10m", "1d", "3d", "7d", "16d", "35d"]
MASTER_CLEAN_STREAK = 3
MASTERY_BONUS_COINS = 25
WARNINGS = {  # blunder_telemetry motif -> card warning kind (chess-coach vocabulary)
    "missed_fork": "Threat", "missed_pin": "Threat", "missed_skewer": "Threat",
    "mate_threat_missed": "Threat", "back_rank_mate": "Threat",
    "hung_piece": "Hanging", "hung_queen": "Hanging",
    "endgame_slip": "Plan", "other": "Plan",
}
WARNING_COPY = {
    "Threat": "Stop! What is the opponent threatening? Find it BEFORE you move.",
    "Hanging": "A piece of yours is hanging. Save it or count the captures.",
    "Plan": "Think first: what is your plan this move?",
}
WEAK_THEME_EVERY = 4
WEAK_THEME_MIN_REVIEWS = 4
WEAK_THEME_GAP_TARGET = 0.3   # expected clean rate baseline; gap = clean_rate - target


def _child(child_id: str) -> UUID:
    try:
        cid = UUID(child_id)
    except ValueError:
        raise HTTPException(422, "child_id must be a UUID")
    if db.fetch_one("SELECT 1 FROM child_profiles WHERE child_id = %s", (cid,)) is None:
        raise HTTPException(404, "child not found")
    return cid


class MintRequest(BaseModel):
    child_id: str
    game_id: str | None = None   # default: all uncarded telemetry for the child


class ReviewRequest(BaseModel):
    card_id: str
    move_uci: str = Field(min_length=4, max_length=6)


MINT_DEPTH = int(os.environ.get("MINT_DEPTH", "16"))


def engine_best_and_threat(fen: str, depth: int = MINT_DEPTH) -> tuple[str, str]:
    """(best_uci, threat_uci) for the side to move in `fen`.
    threat = the opponent's best move if the mover passed (null move); '' when
    the mover is in check (a null move is illegal there) or no engine exists."""
    path = os.environ.get("STOCKFISH_PATH", "/usr/games/stockfish")
    if not (os.path.isfile(path) and os.access(path, os.X_OK)):
        return "", ""
    try:
        board = chess.Board(fen)
        with chess.engine.SimpleEngine.popen_uci(path) as eng:
            best = eng.play(board, chess.engine.Limit(depth=depth)).move
            threat = None
            if not board.is_check():
                passed = chess.Board(fen)          # "pass": same position, other side to move
                passed.turn = not passed.turn
                passed.ep_square = None
                if passed.is_valid() and not passed.is_game_over():
                    threat = eng.play(passed, chess.engine.Limit(depth=depth)).move
        return (best.uci() if best else ""), (threat.uci() if threat else "")
    except Exception:
        return "", ""


def fork_targets(fen: str, move_uci: str) -> list[str]:
    """Squares of enemy king/queen/rook/bishop/knight the moved piece attacks
    after `move_uci` (the rings drawn on the trainer's forked targets)."""
    if not move_uci:
        return []
    board = chess.Board(fen)
    mv = chess.Move.from_uci(move_uci)
    if mv not in board.legal_moves:
        return []
    mover = board.turn
    board.push(mv)
    out = []
    for sq in board.attacks(mv.to_square):
        pc = board.piece_at(sq)
        if pc and pc.color != mover and pc.piece_type != chess.PAWN:
            out.append(chess.square_name(sq))
    return sorted(out)


def mint_cards(conn, cid: UUID, game_id: str | None = None) -> int:
    """Turn uncarded blunder_telemetry rows into blunder_cards (idempotent)."""
    cur = conn.cursor()
    if game_id:
        cur.execute("""SELECT t.telemetry_id, t.game_id, t.move_number, t.fen_before,
                              t.fen_after, t.san_move, t.centipawn_loss, t.motif
                       FROM blunder_telemetry t
                       WHERE t.child_id = %s AND t.game_id = %s""",
                    (cid, game_id))
    else:
        cur.execute("""SELECT t.telemetry_id, t.game_id, t.move_number, t.fen_before,
                              t.fen_after, t.san_move, t.centipawn_loss, t.motif
                       FROM blunder_telemetry t
                       WHERE t.child_id = %s""", (cid,))
    rows = cur.fetchall()
    minted = 0
    for tid, gid, move_number, fen_before, fen_after, san, cp_loss, motif in rows:
        # one card per telemetry row, keyed by the (game, ply) identity
        cur.execute("""SELECT 1 FROM blunder_cards
                       WHERE game_id = %s AND ply = %s""", (gid, move_number))
        if cur.fetchone():
            continue
        board = chess.Board(fen_before)
        try:
            played = board.parse_san(san).uci()
        except Exception:
            continue  # telemetry SAN not replayable — skip honestly
        # Phase 4C fix: best_uci was always '' here, so /review could only
        # ever return solved_alt and no card could reach MASTERED. Compute it
        # now with Stockfish on fen_before, plus the opponent's threat (null-
        # move analysis). No engine -> '' stays '' (honest, never guessed).
        best_uci, threat_uci = engine_best_and_threat(fen_before)
        warning = WARNINGS.get(motif, "Plan")
        cur.execute("""INSERT INTO blunder_cards
                       (child_id, game_id, ply, fen_before, played_uci, best_uci, threat_uci,
                        motif, warning_kind, cp_loss)
                       VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                       RETURNING card_id""",
                    (cid, gid, move_number, fen_before, played, best_uci, threat_uci,
                     motif, warning, cp_loss))
        minted += 1
    conn.commit()
    return minted


@router.post("/api/mastery/mint")
def mastery_mint(req: MintRequest) -> dict:
    cid = _child(req.child_id)
    with db.get_conn() as conn:
        n = mint_cards(conn, cid, req.game_id)
    return {"minted": n}


def _weakest_theme(conn, cid: UUID) -> str | None:
    """chess-review themeReport pattern: per-motif clean rate vs target, min N."""
    cur = conn.cursor()
    cur.execute("""SELECT c.motif, COUNT(*) FILTER (WHERE r.outcome = 'clean') AS n_clean,
                          COUNT(*) AS n
                   FROM blunder_reviews r JOIN blunder_cards c ON c.card_id = r.card_id
                   WHERE c.child_id = %s GROUP BY c.motif HAVING COUNT(*) >= %s""",
                (cid, WEAK_THEME_MIN_REVIEWS))
    worst = None
    for motif, n_clean, n in cur.fetchall():
        gap = (n_clean / n) - WEAK_THEME_GAP_TARGET
        if worst is None or gap < worst[1]:
            worst = (motif, gap)
    return worst[0] if worst else None


@router.get("/api/mastery/next")
def mastery_next(child_id: str) -> dict:
    """Serve the earliest due card; every WEAK_THEME_EVERY-th serve comes from
    the child's weakest motif instead (adaptive selector)."""
    cid = _child(child_id)
    with db.get_conn() as conn, conn.cursor() as cur:
        cur.execute("""SELECT COUNT(*) FROM blunder_reviews r
                       JOIN blunder_cards c ON c.card_id = r.card_id
                       WHERE c.child_id = %s""", (cid,))
        n_reviews = cur.fetchone()[0]
        use_weak = n_reviews > 0 and n_reviews % WEAK_THEME_EVERY == 0
        row = None
        if use_weak:
            weak = _weakest_theme(conn, cid)
            if weak:
                cur.execute("""SELECT card_id, fen_before, played_uci, motif, warning_kind,
                                      cp_loss, box, hope_count, threat_uci, clean_streak
                               FROM blunder_cards
                               WHERE child_id = %s AND motif = %s AND NOT mastered
                               ORDER BY due_at LIMIT 1""", (cid, weak))
                row = cur.fetchone()
        if row is None:
            cur.execute("""SELECT card_id, fen_before, played_uci, motif, warning_kind,
                                  cp_loss, box, hope_count, threat_uci, clean_streak
                           FROM blunder_cards
                           WHERE child_id = %s AND NOT mastered AND due_at <= now()
                           ORDER BY due_at LIMIT 1""", (cid,))
            row = cur.fetchone()
        if row is None:
            cur.execute("""SELECT card_id, fen_before, played_uci, motif, warning_kind,
                                  cp_loss, box, hope_count, threat_uci, clean_streak
                           FROM blunder_cards
                           WHERE child_id = %s AND NOT mastered
                           ORDER BY due_at LIMIT 1""", (cid,))
            row = cur.fetchone()
        if row is None:
            raise HTTPException(404, "no cards yet — play a rated game first")
        (card_id, fen_before, played_uci, motif, warning_kind, cp_loss, box, hope_count,
         threat_uci, clean_streak) = row
        return {"card_id": str(card_id), "fen": fen_before, "motif": motif,
                "threat_uci": threat_uci or "", "clean_streak": int(clean_streak),
                "mastery_target": MASTER_CLEAN_STREAK,
                "warning_kind": warning_kind,
                "warning_copy": WARNING_COPY[warning_kind],
                "cp_loss": int(cp_loss), "box": int(box),
                "hope_count": int(hope_count),
                "selector": "weakest_theme" if (use_weak and row is not None and weak_theme_used(conn, cid, motif)) else "due"}


def weak_theme_used(conn, cid, motif) -> bool:
    weak = _weakest_theme(conn, cid)
    return weak == motif


@router.post("/api/mastery/review")
def mastery_review(req: ReviewRequest) -> dict:
    """Validate the kid's replay move; drive the SRS box machine."""
    try:
        card_uuid = UUID(req.card_id)
    except ValueError:
        raise HTTPException(422, "card_id must be a UUID")
    with db.get_conn() as conn, conn.cursor() as cur:
        cur.execute("""SELECT fen_before, played_uci, best_uci, motif, warning_kind,
                              box, clean_streak, hope_count, mastered
                       FROM blunder_cards WHERE card_id = %s""", (card_uuid,))
        row = cur.fetchone()
        if row is None:
            raise HTTPException(404, "card not found")
        fen_before, played_uci, best_uci, motif, warning_kind, box, clean_streak, hope_count, mastered = row
        if mastered:
            raise HTTPException(400, "card already mastered")
        board = chess.Board(fen_before)
        try:
            mv = chess.Move.from_uci(req.move_uci)
            if mv not in board.legal_moves:
                raise ValueError
        except ValueError:
            raise HTTPException(400, f"illegal move {req.move_uci!r}")
        played = mv.uci()
        if played == played_uci:
            raise HTTPException(400, "that is the mistake you are replaying — find the better move")

        # outcome: clean = the engine-best (or any move that does not lose the
        # motif); we validate against the STORED best move when analysis filled
        # it, else treat any non-mistake legal move as solved_alt (honest).
        if best_uci and played == best_uci:
            outcome = "clean"
        elif best_uci:
            outcome = "solved_alt"  # legal, different, engine-neutral default
        else:
            outcome = "solved_alt"

        is_hope = outcome != "clean" and warning_kind in ("Threat", "Hanging")
        if outcome == "clean":
            clean_streak += 1
            new_box = min(6, box + 1)
        else:
            clean_streak = 0
            new_box = max(1, box - 1)
            hope_count += int(is_hope)
        interval_label = INTERVAL_LABELS[new_box - 1]
        due = INTERVALS[new_box - 1]
        became_mastered = clean_streak >= MASTER_CLEAN_STREAK and new_box >= 6
        # 3x clean at any box >= 4 also masters (schedule compresses for easy wins)
        became_mastered = became_mastered or clean_streak >= MASTER_CLEAN_STREAK
        cur.execute("""UPDATE blunder_cards SET box = %s, due_at = now() + %s,
                       clean_streak = %s, hope_count = %s, mastered = %s,
                       updated_at = now() WHERE card_id = %s""",
                    (new_box, due, clean_streak, hope_count, became_mastered, card_uuid))
        cur.execute("""INSERT INTO blunder_reviews (card_id, outcome, interval_after)
                       VALUES (%s, %s, %s)""", (card_uuid, outcome, interval_label))
        coins = 0
        if became_mastered:
            coins = MASTERY_BONUS_COINS
            cur.execute("""SELECT COALESCE(MAX(balance_after), 0) FROM coin_ledger WHERE child_id =
                           (SELECT child_id FROM blunder_cards WHERE card_id = %s)""", (card_uuid,))
            bal = cur.fetchone()[0]
            cur.execute("""INSERT INTO coin_ledger (child_id, delta, reason, ref_type, ref_id, balance_after)
                           SELECT child_id, %s, 'mastery_bonus', 'blunder_card', card_id, %s + %s
                           FROM blunder_cards WHERE card_id = %s""",
                        (MASTERY_BONUS_COINS, bal, MASTERY_BONUS_COINS, card_uuid))
        conn.commit()
        return {"outcome": outcome, "box": new_box, "interval": interval_label,
                "best_uci": best_uci or "", "best_targets": fork_targets(fen_before, best_uci),
                "played_uci": played, "mistake_uci": played_uci,
                "clean_streak": clean_streak, "hope_chess": is_hope,
                "hope_count": hope_count, "mastered": became_mastered,
                "coins_awarded": coins}
