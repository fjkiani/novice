#!/usr/bin/env python3
"""fit_maia2_sub1100.py — Phase 4A boss calibration, user-directed CONTINUOUS fit.

Directive (2026-12-25, supersedes the bucket hard-floor plan):
  * NO second monthly PGN stream; fit on ALL sub-1100 Rapid/Classical games the
    collector gathered (Lichess Glicko-2 floor is 400, new accounts start at
    1500, so the 400-Elo Rapid bucket is naturally ultra-sparse).
  * CONTINUOUS REGRESSION: per 100-pt band, grid-fit (T_b, tau_b), then regress
    T_b and tau_b against band Elo through the identity point (frac=0 -> T=1,
    tau=1):  T(E)=1+K_T*(1100-E)/800,  tau(E)=1-K_tau*(1100-E)/800.
  * Report EXACT per-band sample counts (400-599, 600-799, 800-999, 1000-1099),
    KL divergence, and residual error honestly — sparse/empty bands are reported
    as sparse/empty. Zero fake numbers, no hard-fail theater.

Model: Maia-2 FP32 ONNX (fastapi/models/maia2_rapid_fp32.onnx), the same worker
the bosses use (fastapi/app/maia2_worker.py).

Fit target, per position: human played moves are a point mass, so
    KL(human || model) = -log p_model(played move)
    p_model ∝ exp(z/T) restricted to the top-p nucleus (worker sampler §3).

Output: fastapi/models/boss_calibration.json
Usage: python3 scripts/fit_maia2_sub1100.py [corpus.pgn]
       (default /workspace/p4/sub1100_games.pgn)
"""
from __future__ import annotations

import json
import math
import os
import re
import sys
from datetime import datetime, timezone

import chess
import numpy as np

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "fastapi", "app"))
from maia2_worker import all_possible_moves, get_worker  # noqa: E402

CORPUS_MONTH = "lichess_db_standard_rated_2026-11 (CC0-1.0, Lichess)"
BANDS = ((400, 599), (600, 799), (800, 999), (1000, 1099))
MAX_POSITIONS_PER_BAND = 400
MAX_POS_PER_GAME = 3
MIN_PLIES = 12
GRID_T = [round(x, 2) for x in np.arange(1.0, 4.01, 0.25)]
GRID_TAU = [round(x, 2) for x in np.arange(0.50, 0.96, 0.05)]
SPARSE_BAND_POSITIONS = 40   # below this a band is flagged sparse (still reported, never faked)


def band_of(elo: int) -> tuple[int, int] | None:
    lo = (elo // 200) * 200 if elo < 1000 else 1000
    for lo_b, hi_b in BANDS:
        if lo_b <= elo <= hi_b:
            return (lo_b, hi_b)
    return None


def parse_corpus(path: str) -> dict[tuple[int, int], list[tuple[int, list[str]]]]:
    """Plain multi-game PGN (sub1100_games.pgn) -> {band: [(min_elo, san_moves)]}."""
    out: dict[tuple[int, int], list[tuple[int, list[str]]]] = {b: [] for b in BANDS}
    we = be = None
    moves: list[str] | None = None
    san_re = re.compile(
        r"(?:[NBRQK][a-h1-8]?[a-h1-8]?[x-]?[a-h][1-8]|[a-h][x-]?[a-h]?[1-8]?(?:=[NBRQK])?|O-O-O|O-O)[+#]?")
    for line in open(path, errors="replace"):
        if line.startswith("[WhiteElo"):
            try: we = int(line.split('"')[1])
            except (ValueError, IndexError): we = None
        elif line.startswith("[BlackElo"):
            try: be = int(line.split('"')[1])
            except (ValueError, IndexError): be = None
        elif line.startswith("[Event "):
            we = be = None; moves = None
        elif moves is None and line.strip() and not line.startswith("["):
            moves = []
        # Lichess PGN: the result token ends the MOVES line inline (... 0-1)
        stripped = line.strip()
        if moves is not None and stripped and not stripped.startswith("["):
            clean = re.sub(r"\{[^}]*\}", " ", stripped)   # strip { [%clk ...] } comments
            moves.extend(t.rstrip("+#") for t in san_re.findall(clean))
            if stripped.endswith(("1-0", "0-1", "1/2-1/2", "*")):
                if we is not None and be is not None and max(we, be) < 1100:
                    b = band_of(min(we, be))
                    if b is not None and len(moves) >= MIN_PLIES:
                        out[b].append((min(we, be), moves))
                moves = None
                continue
    return out


def positions_and_human_moves(san_moves: list[str], max_pos: int) -> list[tuple[str, str]]:
    """(fen, played_uci) at even plies 8..40."""
    board = chess.Board()
    out = []
    for ply, san in enumerate(san_moves):
        try:
            mv = board.parse_san(san)
        except Exception:
            break
        if 8 <= ply < 40 and len(out) < max_pos and ply % 2 == 0:
            out.append((board.fen(), mv.uci()))
        board.push(mv)
        if board.is_game_over():
            break
    return out


def calibrated_p(z: np.ndarray, T: float, tau: float) -> np.ndarray:
    p = np.exp(z / T); p /= p.sum()
    order = np.argsort(-p)
    cum = np.cumsum(p[order])
    nucleus = order[cum <= tau]
    if len(nucleus) == 0: nucleus = order[:1]
    pn = np.zeros_like(p); pn[nucleus] = p[nucleus] / p[nucleus].sum()
    return pn


def fit_band_T_tau(zs: list[np.ndarray], played: list[int]) -> tuple[float, float, float]:
    """Grid over (T, tau); minimize mean -log p(played). Returns (T, tau, min_CE)."""
    best = None
    for T in GRID_T:
        # precompute softmax base for this T
        ps = []
        for z in zs:
            e = np.exp(z / T); ps.append(e / e.sum())
        for tau in GRID_TAU:
            ce = 0.0
            for p, li in zip(ps, played):
                order = np.argsort(-p)
                cum = np.cumsum(p[order])
                nucleus = order[cum <= tau]
                if len(nucleus) == 0: nucleus = order[:1]
                s = p[nucleus].sum()
                ce += -math.log(max(p[li] / s, 1e-12))
            ce /= len(ps)
            if best is None or ce < best[2]:
                best = (T, tau, ce)
    return best


def regress_through_identity(fracs: list[float], values: list[float]) -> dict:
    """Least squares v = 1 + K*frac (identity point pinned): K = sum(f*(v-1))/sum(f^2).
    Returns K, per-point residual, R^2 (1 - SSres/SStot about the fitted line)."""
    n = len(fracs)
    if n == 0 or sum(f * f for f in fracs) == 0:
        return {"K": None, "residuals": [], "r2": None}
    K = sum(f * (v - 1.0) for f, v in zip(fracs, values)) / sum(f * f for f in fracs)
    residuals = [v - (1.0 + K * f) for f, v in zip(fracs, values)]
    ss_res = sum(r * r for r in residuals)
    mean_v = sum(values) / n
    ss_tot = sum((v - mean_v) ** 2 for v in values)
    r2 = 1.0 - ss_res / ss_tot if ss_tot > 0 else None
    return {"K": round(K, 4), "residuals": [round(r, 4) for r in residuals],
            "residual_rms": round(math.sqrt(ss_res / n), 4), "r2": (round(r2, 4) if r2 is not None else None)}


def main() -> int:
    path = sys.argv[1] if len(sys.argv) > 1 else "/workspace/p4/sub1100_games.pgn"
    if not os.path.exists(path):
        print(f"corpus missing: {path}", file=sys.stderr); return 1
    games = parse_corpus(path)
    total_games = sum(len(v) for v in games.values())
    print(f"[corpus] games: " + ", ".join(f"{lo}-{hi}: {len(g)}" for (lo, hi), g in games.items()))
    if total_games == 0:
        print("FATAL: corpus empty", file=sys.stderr); return 2

    worker = get_worker()
    _, move_index = all_possible_moves()

    bands_out = {}
    T_pts, tau_pts, frac_pts = [], [], []
    for lo, hi in BANDS:
        band_games = games[(lo, hi)]
        mid = (lo + hi) // 2
        frac = (1100 - mid) / 800.0
        zs, played, n_pos = [], [], 0
        budget = MAX_POSITIONS_PER_BAND
        per_game = max(1, MAX_POS_PER_GAME)
        for min_elo, san_moves in band_games:
            if n_pos >= budget: break
            for fen, played_uci in positions_and_human_moves(san_moves, per_game):
                if played_uci not in move_index: continue
                logits, _val, legal = worker.move_logits(fen, mid, mid)
                if played_uci not in legal: continue
                z = np.array([logits[move_index[u]] for u in legal], dtype=np.float64)
                zs.append(z); played.append(legal.index(played_uci)); n_pos += 1
                if n_pos >= budget: break

        entry = {
            "elo_range": [lo, hi], "n_games": len(band_games), "n_positions": n_pos,
            "band_mid_elo": mid, "frac_to_identity": round(frac, 4),
        }
        if n_pos >= 5:
            T, tau, ce = fit_band_T_tau(zs, played)
            entry.update({
                "T_fit": round(T, 3), "tau_fit": round(tau, 3),
                "cross_entropy_nats": round(ce, 4),
                "kl_bits": round(ce / math.log(2), 4),
                "sparse": n_pos < SPARSE_BAND_POSITIONS,
            })
            T_pts.append(T); tau_pts.append(tau); frac_pts.append(frac)
        else:
            entry.update({"T_fit": None, "tau_fit": None, "cross_entropy_nats": None,
                          "kl_bits": None, "sparse": True,
                          "note": "too few positions to fit honestly — reported as-is"})
        bands_out[f"{lo}-{hi}"] = entry

    # continuous regression through the identity point
    regT = regress_through_identity(frac_pts, T_pts)
    regTau = regress_through_identity(frac_pts, tau_pts)
    K_T = regT["K"] if regT["K"] is not None else 1.0
    K_tau = regTau["K"] if regTau["K"] is not None else 0.5
    K_T = round(min(3.0, max(0.0, K_T)), 4)
    K_tau = round(min(0.95, max(0.05, K_tau)), 4)

    out = {
        "K_T": K_T, "K_tau": K_tau,
        "fitted_at": datetime.now(timezone.utc).isoformat(),
        "corpus": {"source": CORPUS_MONTH, "license": "CC0-1.0",
                   "time_controls": ["rapid", "classical"],
                   "selection": "both players < 1100 (Glicko-2 floor 400; continuous "
                                "regression per user directive — no bucket hard floor)",
                   "n_games_total": total_games},
        "fit_method": "per-band 2-D grid (T x top-p tau) minimizing mean "
                      "KL(human||model) = -log p_model(played move); then least-squares "
                      "regression of T_b and tau_b vs band Elo through the identity "
                      "point (frac=0 -> T=1, tau=1)",
        "grid": {"T": GRID_T, "tau": GRID_TAU},
        "bands": bands_out,
        "regression": {
            "K_T": regT, "K_tau": regTau,
            "identity_point": "T=1, tau=1 at E>=1100 (pinned)",
            "clamped": {"K_T": K_T, "K_tau": K_tau},
            "bands_used": len(frac_pts),
        },
        "pin_fallback": {"K_T": 1.0, "K_tau": 0.5},
    }
    dest = os.path.join(os.path.dirname(__file__), "..", "fastapi", "models", "boss_calibration.json")
    with open(dest, "w") as f:
        json.dump(out, f, indent=2)
    print(json.dumps(out["bands"], indent=2))
    print(f"[fit] K_T={K_T} K_tau={K_tau} (bands used: {len(frac_pts)}) -> {dest}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
