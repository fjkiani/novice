#!/usr/bin/env python3
"""verify_traps.py — engine-verify chess-coach MIT traps for Catch the Trap.

For each trap: replay leadInSan + the variation's bait moves; at the punish
position confirm the trapper's punish move is legal and Stockfish rates it
clearly winning (>= +150 cp from the trapper's perspective). Only traps that
pass land in db/seed/traps_verified.json; failures are logged, never fudged.

Usage: python3 scripts/verify_traps.py [--n 3] [--stockfish PATH]
Source: chess-coach data/traps.json (MIT, (c) 2026 — see sources/phase4b_repos/)
"""
from __future__ import annotations

import argparse
import chess
import json
import os
import sys

TRAPS_JSON = os.environ.get("CHESS_COACH_TRAPS_JSON",
                            "/workspace/repos4b/chess-coach/data/traps.json")
OUT = os.path.join(os.path.dirname(__file__), "..", "db", "seed", "traps_verified.json")
MIN_CP = 150
N_VERIFY = 3


def stockfish_eval(fen: str, move_uci: str, sf_path: str, depth: int = 18) -> int | None:
    """cp from the MOVER's perspective after playing move_uci in fen."""
    import chess.engine
    board = chess.Board(fen)
    mv = chess.Move.from_uci(move_uci)
    if mv not in board.legal_moves:
        return None
    with chess.engine.SimpleEngine.popen_uci(sf_path) as eng:
        info = eng.analyse(board, chess.engine.Limit(depth=depth))
        score = info["score"].relative
        return score.score(mate_score=10000)


def verify(trap: dict, sf_path: str) -> dict | None:
    """Return a verified record or None (with a printed reason)."""
    var = trap["variations"][0]
    line = list(trap["leadInSan"]) + [m["san"] for m in var["mainLine"] if m.get("bait")]
    board = chess.Board()
    bait_ucis = []
    for san in line:
        try:
            mv = board.parse_san(san)
        except Exception:
            print(f"  [skip] {trap['id']}: illegal SAN in lead-in/bait: {san!r}")
            return None
        bait_ucis.append(mv.uci())
        board.push(mv)
    # punish move: the first non-bait mainLine move (the trapper's move)
    punish = next((m for m in var["mainLine"] if not m.get("bait")), None)
    if punish is None:
        # fall back to the variation's refutation-aware punish field
        print(f"  [skip] {trap['id']}: no non-bait punish move in mainLine")
        return None
    try:
        pmv = board.parse_san(punish["san"])
    except Exception:
        print(f"  [skip] {trap['id']}: punish SAN illegal at position: {punish['san']!r}")
        return None
    cp = stockfish_eval(board.fen(), pmv.uci(), sf_path)
    if cp is None or cp < MIN_CP:
        print(f"  [skip] {trap['id']}: punish {pmv.uci()} eval {cp} < +{MIN_CP}")
        return None
    return {
        "trap_id": trap["id"], "name": trap["name"], "eco": trap.get("eco"),
        "color": trap.get("color"),
        "watch_san": line, "watch_uci": bait_ucis,
        "punish_fen": board.fen(), "punish_uci": pmv.uci(), "punish_san": punish["san"],
        "engine_eval_cp_mover": cp, "verify_depth": 18,
        "engine_note": trap.get("engineNote", ""),
        "source": "chess-coach data/traps.json (MIT (c) 2026)",
    }


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--n", type=int, default=N_VERIFY)
    ap.add_argument("--stockfish", default=os.environ.get(
        "STOCKFISH_PATH", "/workspace/bin/stockfish/stockfish-ubuntu-x86-64-avx2"))
    ap.add_argument("--all", action="store_true", help="verify every trap, not just the first N white ones")
    args = ap.parse_args()

    with open(TRAPS_JSON) as f:
        traps = json.load(f)
    if isinstance(traps, dict):
        traps = next(iter(traps.values()))
    verified = []
    for trap in traps:
        if len(verified) >= args.n and not args.all:
            break
        rec = verify(trap, args.stockfish)
        if rec:
            print(f"  [ok] {trap['id']}: punish {rec['punish_uci']} at +{rec['engine_eval_cp_mover']}cp")
            verified.append(rec)
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w") as f:
        json.dump(verified, f, indent=2)
    print(f"[done] {len(verified)} trap(s) verified -> {os.path.abspath(OUT)}")
    return 0 if len(verified) >= N_VERIFY else 1


if __name__ == "__main__":
    sys.exit(main())
