"""
stockfish_analyzer.py — post-game analysis: Stockfish 16 UCI (depth 12, MultiPV 3),
patzer-inspired move classification, tactical-motif detection, and boss quest spawn.

Classification thresholds (patzer, MIT: chess.com-style tiers mapped to centipawn
loss against the best engine line):
  best <=10 | excellent <=25 | good <=60 | inaccuracy <=120 | mistake <=300 | blunder >300
`brilliant`/`great`/`book` are heuristic: brilliant = sacrificial best move that
stays winning; book = position within 8 plies of the starting FEN.
"""
from __future__ import annotations

import json
import os
import subprocess
from dataclasses import dataclass, field

import chess

STOCKFISH_PATH = os.environ.get("STOCKFISH_PATH", "/usr/games/stockfish")
DEPTH = int(os.environ.get("ANALYZER_DEPTH", "12"))
MULTIPV = 3
MAX_PLIES = 80

CLASSIFICATION_TIERS = [
    ("brilliant", 0, 10, True),   # (tier, min_cp, max_cp, sacrificial-only)
    ("best", 0, 10, False),
    ("excellent", 11, 25, False),
    ("good", 26, 60, False),
    ("inaccuracy", 61, 120, False),
    ("mistake", 121, 300, False),
    ("blunder", 301, 10**9, False),
]


@dataclass
class PlyEval:
    fen_before: str
    san: str
    move_number: int
    best_cp: int                 # engine best line, mover's perspective
    played_cp: int               # played move eval, mover's perspective
    centipawn_loss: int
    classification: str
    best_move_uci: str
    pv_lines: list[list[str]] = field(default_factory=list)


@dataclass
class BlunderRecord:
    move_number: int
    san_move: str
    fen_before: str
    fen_after: str
    centipawn_loss: int
    motif: str
    motif_tags: list[str]


def _cp(score: "chess.engine.PovScore", mover: chess.Color) -> int:
    """Mate scores clamp to +/-10000 cp from the mover's perspective."""
    rel = score.pov(mover)
    if rel.is_mate():
        return 10000 if rel.mate() > 0 else -10000
    return max(-10000, min(10000, rel.score()))


def analyze_game(pgn: str, depth: int = DEPTH, multipv: int = MULTIPV) -> list[PlyEval]:
    """Analyze every ply (cap 80) of a legal PGN with Stockfish UCI."""
    import chess.engine

    game = chess.pgn.read_game(__import__("io").StringIO(pgn))
    if game is None or game.errors:
        raise ValueError("invalid PGN")
    results: list[PlyEval] = []
    # python-chess speaks UCI natively; use it for robust engine I/O.
    engine = chess.engine.SimpleEngine.popen_uci(STOCKFISH_PATH)
    try:
        board = game.board()
        info_cap = chess.engine.Limit(depth=depth)
        for move in game.mainline_moves():
            if board.ply() >= MAX_PLIES:
                break
            mover = board.turn
            fen_before = board.fen()
            san = board.san(move)
            info = engine.analyse(board, info_cap, multipv=multipv)
            # info: list of InfoDict, best first
            best = info[0]
            best_cp = _cp(best["score"], mover)
            best_move_uci = best["pv"][0].uci()
            played_info = next((i for i in info if i.get("pv") and i["pv"][0] == move), None)
            if played_info is not None:
                played_cp = _cp(played_info["score"], mover)
            else:
                # played move not in top-N PVs: evaluate it directly
                d = engine.analyse(board, info_cap, root_moves=[move])
                d0 = d[0] if isinstance(d, list) else d
                played_cp = _cp(d0["score"], mover)
            cpl = max(0, best_cp - played_cp)
            cls = "book" if board.ply() < 8 else _classify(cpl, board, move, best_cp, played_cp)
            pv_lines = [[m.uci() for m in i["pv"][:4]] for i in info if "pv" in i]
            results.append(PlyEval(fen_before=fen_before, san=san, move_number=board.ply() + 1,
                                   best_cp=best_cp, played_cp=played_cp, centipawn_loss=cpl,
                                   classification=cls, best_move_uci=best_move_uci,
                                   pv_lines=pv_lines))
            board.push(move)
    finally:
        engine.quit()
    return results


def _classify(cpl: int, board: chess.Board, move: chess.Move, best_cp: int, played_cp: int) -> str:
    if cpl <= 10 and best_cp >= 100 and _is_sacrifice(board, move):
        return "brilliant"
    for tier, lo, hi, _sac in CLASSIFICATION_TIERS:
        if tier == "brilliant":
            continue
        if lo <= cpl <= hi:
            return tier
    return "blunder"


def _is_sacrifice(board: chess.Board, move: chess.Move) -> bool:
    """Heuristic: moving a piece to a square attacked by lower-value enemy piece."""
    piece = board.piece_at(move.from_square)
    if piece is None:
        return False
    b = board.copy()
    b.push(move)
    attackers = b.attackers(not piece.color, move.to_square)
    for sq in attackers:
        atk = b.piece_at(sq)
        if atk is not None and _value(atk) < _value(piece):
            return True
    return False


def _value(piece: "chess.Piece") -> int:
    return {chess.PAWN: 1, chess.KNIGHT: 3, chess.BISHOP: 3, chess.ROOK: 5, chess.QUEEN: 9,
            chess.KING: 100}[piece.piece_type]


def detect_motif(ply: PlyEval, board_after: chess.Board) -> tuple[str, list[str]]:
    """Classify the tactical motif of one blunder (patzer-inspired heuristics).
    Returns (primary_motif, tags) using the blunder_telemetry CHECK vocabulary."""
    tags: list[str] = []
    mover = not board_after.turn  # side who just moved
    # hung_piece / hung_queen: moved piece is capturable at a material loss
    last = board_after.peek()
    moved = board_after.piece_at(last.to_square)
    hung = False
    if moved is not None:
        attackers = board_after.attackers(not mover, last.to_square)
        defenders = board_after.attackers(mover, last.to_square)
        min_attacker = min((_value(board_after.piece_at(s)) for s in attackers
                            if board_after.piece_at(s)), default=99)
        if attackers and (not defenders or min_attacker < _value(moved)):
            hung = True
            if moved.piece_type == chess.QUEEN:
                return "hung_queen", ["hung_piece", "queen_trade_avoided"]
            return "hung_piece", ["hung_piece"]
    # missed_fork: the best move created a double attack the played move lost
    if ply.best_move_uci:
        b = board_after.copy()
        b.pop()  # back to before the played move
        best = chess.Move.from_uci(ply.best_move_uci)
        if best in b.legal_moves:
            b.push(best)
            forked = _counts_double_attack(b)
            b.pop()
            if forked:
                tags.append("fork_threat")
                return "missed_fork", tags + ["missed_tactic"]
    # back_rank_mate: mover's king on back rank with escape squares blocked
    king_sq = board_after.king(mover)
    if king_sq is not None:
        rank = chess.square_rank(king_sq)
        back_rank = (rank == 0 and mover == chess.WHITE) or (rank == 7 and mover == chess.BLACK)
        if back_rank and not board_after.legal_moves:
            return "back_rank_mate", ["back_rank_weakness"]
        if back_rank:
            tags.append("back_rank_weakness")
    if hung:
        return "hung_piece", tags
    return "other", tags


def _counts_double_attack(b: chess.Board) -> bool:
    """True if the side to move just created >=2 simultaneous attacks on
    higher-or-equal value undefended targets."""
    mover = not b.turn
    targets = 0
    last_to = b.peek().to_square
    for sq in chess.SQUARES:
        piece = b.piece_at(sq)
        if piece is None or piece.color == mover:
            continue
        if sq == last_to or not b.is_attacked_by(mover, sq):
            continue
        defended = b.attackers(not mover, sq)
        if not defended or _value(b.piece_at(last_to)) <= _value(piece):
            targets += 1
    return targets >= 2


# ---------------------------------------------------------------------------
# Phase 2 — LIVE single-ply classifier (~120ms budget, Stockfish depth 10).
# Called by the Colyseus room right after each player move; NOT post-game.
# ---------------------------------------------------------------------------
SINGLE_PLY_DEPTH = int(os.environ.get("SINGLE_PLY_DEPTH", "10"))

# patzer tier -> kid-facing tier (chess.com-style naming)
_KID_TIERS = {
    "brilliant": "brilliant",
    "best": "great",
    "excellent": "great",
    "good": "good",
    "inaccuracy": "inaccuracy",
    "mistake": "mistake",
    "blunder": "blunder",
}


def classify_single_move(fen_before: str, san: str) -> dict:
    """Evaluate ONE move at depth 10 and return a patzer-style classification,
    the centipawn loss vs the engine's best, and the best-move SAN."""
    import chess.engine

    board = chess.Board(fen_before)
    if board.is_game_over():
        raise ValueError("position is game over")
    try:
        move = board.parse_san(san)
    except Exception as e:
        raise ValueError(f"illegal or ambiguous SAN {san!r}: {e}")

    engine = chess.engine.SimpleEngine.popen_uci(STOCKFISH_PATH)
    try:
        limit = chess.engine.Limit(depth=SINGLE_PLY_DEPTH)
        info = engine.analyse(board, limit, multipv=1)
        best_cp = _cp(info[0]["score"], board.turn)
        best_move_uci = info[0]["pv"][0].uci()
        played = engine.analyse(board, limit, root_moves=[move])
        p0 = played[0] if isinstance(played, list) else played
        played_cp = _cp(p0["score"], board.turn)
    finally:
        engine.quit()

    cpl = max(0, best_cp - played_cp)
    cls = _classify(cpl, board, move, best_cp, played_cp)
    if board.ply() < 4:
        cls = "best" if cpl <= 10 else cls
    kid = _KID_TIERS.get(cls, "blunder")
    best_san = board.san(chess.Move.from_uci(best_move_uci))
    return {"classification": kid, "centipawn_loss": cpl,
            "best_move_san": best_san, "played_cp": played_cp, "best_cp": best_cp}
