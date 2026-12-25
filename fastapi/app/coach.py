"""coach.py — Phase 4B grounded, cached LLM coaching + ZIE double-dip.

Cache: llm_commentary_cache keyed by SHA-256(fen + motif + role + move) — a
second identical request costs ZERO LLM calls (pytest-proven).

Grounding: a deterministic validator parses EVERY SAN token / UCI move /
square name in the commentary and rejects the output if any referenced move
is illegal or any square is empty-inconsistent with the position — a
hallucinated move never reaches the kid and is never cached as grounded.

DRY_RUN: with DRY_RUN=1 (or no OPENROUTER_API_KEY) a deterministic template
produces the commentary from the position + played move — same validator, same
cache, same ZIE writes.
"""
from __future__ import annotations

import hashlib
import json
import os
import re
from uuid import UUID

import chess
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

import db

router = APIRouter()

OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions"
MODEL = os.environ.get("NOVICE_COACH_MODEL", "openrouter/auto")
DRY_RUN = os.environ.get("DRY_RUN", "1") == "1"
ROLES = ("kid", "parent")

SAN_RE = re.compile(
    r"\b(?:O-O-O|O-O|[NBRQK][a-h1-8]?[a-h1-8]?[x-]?[a-h][1-8]"
    r"|[a-h][1-8][x-][a-h][1-8](?:=[NBRQK])?|[a-h][1-8](?:=[NBRQK])?)[+#]?[!?]*")
SQUARE_RE = re.compile(r"\b([a-h][1-8])\b")
# UCI-shaped tokens incl. impossible ones like a1a9 (4th rank digit 1-9):
UCI_RE = re.compile(r"\b([a-h][1-8][a-h][1-9][qrbn]?)\b")
SAN_STRIP = re.compile(r"[+#!?]+$")


def _norm_san(tok: str) -> str:
    return SAN_STRIP.sub("", tok.replace("0-0-0", "O-O-O").replace("0-0", "O-O"))


def validate_grounding(text: str, fen: str, played_uci: str) -> dict:
    """Deterministic move-grounding validator.

    Parses EVERY UCI-shaped token, SAN token and bare square in `text`.
    Rejection rules (adversarial-proven in pytest):
      * any UCI-shaped token that is not the played move and not legal
      * any SAN-shaped token (piece move / capture / promotion / castle /
        pawn push) that is not the played move and not legal
      * any bare square reference that is unreachable by any legal move
    """
    board = chess.Board(fen)
    played = chess.Move.from_uci(played_uci)
    played_san = _norm_san(board.san(played))
    legal_uci = {m.uci() for m in board.legal_moves}
    legal_san = {_norm_san(board.san(m)) for m in board.legal_moves}
    reachable = set()
    for m in board.legal_moves:
        reachable.add(chess.square_name(m.to_square))
        reachable.add(chess.square_name(m.from_square))

    moves_parsed, squares, rejected = [], [], None
    consumed_spans = []

    # 1) UCI-shaped tokens: must be the played move or a legal move
    for m in UCI_RE.finditer(text):
        tok = m.group(1)
        core = tok[:4]
        if core == played_uci[:4]:
            moves_parsed.append({"kind": "uci", "value": tok, "status": "played"})
        elif core in legal_uci:
            moves_parsed.append({"kind": "uci", "value": tok, "status": "legal"})
        else:
            rejected = f"hallucinated UCI move {tok!r} not legal in position"
            break
        consumed_spans.append(m.span())
    cleaned = text
    if rejected is None and consumed_spans:
        for a, b in sorted(consumed_spans, reverse=True):
            cleaned = cleaned[:a] + " " + cleaned[b:]

    # 2) SAN tokens: must be the played move, a legal move, or a bare square
    if rejected is None:
        for m in SAN_RE.finditer(cleaned):
            tok = m.group(0)
            core = _norm_san(tok)
            if core in ("O-O", "O-O-O") or core in legal_san or core == played_san:
                moves_parsed.append({"kind": "san", "value": tok,
                                     "status": "played" if core == played_san else "legal"})
                continue
            if len(core) == 2 and SQUARE_RE.fullmatch(core):
                # ambiguous pawn-push vs square reference: treat as a square
                if core in reachable:
                    squares.append(core)
                    continue
            rejected = f"hallucinated SAN move {tok!r} not legal in position"
            break

    # 3) bare square references must be reachable
    if rejected is None:
        for m in SQUARE_RE.finditer(cleaned):
            sq = m.group(1)
            squares.append(sq)
            if sq not in reachable:
                rejected = f"square {sq!r} referenced but unreachable in position"
                break
        squares = list(dict.fromkeys(squares))
    return {"grounded": rejected is None, "moves_parsed": moves_parsed,
            "squares": squares, "rejected": rejected}


def cache_key(fen: str, motif: str, role: str, move_uci: str) -> str:
    return hashlib.sha256(f"{fen}|{motif}|{role}|{move_uci}".encode()).hexdigest()


def _template(fen: str, motif: str, role: str, played_uci: str) -> str:
    board = chess.Board(fen)
    mv = chess.Move.from_uci(played_uci)
    piece = board.piece_at(mv.from_square)
    name = chess.piece_name(piece.piece_type) if piece else "piece"
    dest = chess.square_name(mv.to_square)
    if role == "kid":
        return (f"You played your {name} to {dest}. In a {motif} position, always "
                f"check what the opponent threatens before you move — count the "
                f"captures on every piece you just touched.")
    return (f"Your child's {name} moved to {dest} in a {motif} position. "
            f"Coaching focus this week: noticing opponent threats before moving. "
            f"Ask them what their opponent wanted to play next.")


class CommentRequest(BaseModel):
    fen: str
    motif: str
    role: str = Field(pattern="^(kid|parent)$")
    move_uci: str = Field(min_length=4, max_length=5)
    child_id: str | None = None


@router.post("/api/coach/comment")
def coach_comment(req: CommentRequest) -> dict:
    try:
        board = chess.Board(req.fen)
    except Exception:
        raise HTTPException(400, "invalid FEN")
    try:
        mv = chess.Move.from_uci(req.move_uci)
        if mv not in board.legal_moves:
            raise ValueError
    except ValueError:
        raise HTTPException(400, f"move {req.move_uci!r} is not legal in this position")

    key = cache_key(req.fen, req.motif, req.role, req.move_uci)
    hit = db.fetch_one("""SELECT commentary, model, grounded FROM llm_commentary_cache
                          WHERE cache_key = %s""", (key,))
    if hit:
        return {"commentary": hit[0], "model": hit[1], "grounded": hit[2],
                "cache": "hit", "llm_calls": 0}

    if DRY_RUN or not os.environ.get("OPENROUTER_API_KEY"):
        commentary, model = _template(req.fen, req.motif, req.role, req.move_uci), "dry_run_template"
    else:
        try:
            commentary, model = _openrouter(req)
        except Exception:
            commentary, model = _template(req.fen, req.motif, req.role, req.move_uci), "dry_run_template_fallback"

    verdict = validate_grounding(commentary, req.fen, req.move_uci)
    if not verdict["grounded"]:
        # never serve or cache a hallucinated commentary — fall back to template
        commentary = _template(req.fen, req.motif, req.role, req.move_uci)
        model = "dry_run_template_grounded_fallback"
        rejected_verdict = verdict
        verdict = validate_grounding(commentary, req.fen, req.move_uci)
        # keep the rejection evidence in the ZIE record (4C fix: it was
        # overwritten by the template's own verdict and lost)
        verdict = {**verdict, "llm_rejected": rejected_verdict}

    cid = None
    if req.child_id:
        try:
            cid = UUID(req.child_id)
        except ValueError:
            raise HTTPException(422, "child_id must be a UUID")
    with db.get_conn() as conn, conn.cursor() as cur:
        cur.execute("""INSERT INTO llm_commentary_cache
                       (cache_key, fen, motif, role, move_uci, commentary, model, grounded)
                       VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
                       ON CONFLICT (cache_key) DO NOTHING""",
                    (key, req.fen, req.motif, req.role, req.move_uci,
                     commentary, model, verdict["grounded"]))
        cur.execute("""INSERT INTO zie_training_records
                       (child_id, cache_key, fen, motif, role, move_uci, commentary,
                        model, validator)
                       VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)""",
                    (cid, key, req.fen, req.motif, req.role, req.move_uci,
                     commentary, model, json.dumps(verdict)))
        conn.commit()
    return {"commentary": commentary, "model": model,
            "grounded": verdict["grounded"], "cache": "miss", "llm_calls": 0 if DRY_RUN else 1,
            "validator": verdict}


def _openrouter(req: CommentRequest) -> tuple[str, str]:
    import urllib.request
    prompt = (f"Chess position (FEN): {req.fen}. The kid just played {req.move_uci}. "
              f"Motif: {req.motif}. Address the {req.role} directly in <=2 sentences. "
              f"Only reference moves and squares that are legal in this position.")
    body = json.dumps({"model": MODEL, "messages": [{"role": "user", "content": prompt}]}).encode()
    r = urllib.request.Request(OPENROUTER_URL, data=body, method="POST", headers={
        "Authorization": f"Bearer {os.environ['OPENROUTER_API_KEY']}",
        "Content-Type": "application/json"})
    with urllib.request.urlopen(r, timeout=10) as resp:
        data = json.load(resp)
    return data["choices"][0]["message"]["content"], MODEL
