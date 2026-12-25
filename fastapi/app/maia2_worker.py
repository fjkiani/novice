"""
maia2_worker.py — zero-torch Maia-2 FP32 ONNX inference + sub-1100 ELO sampler.

Ported 1:1 from maia2 0.11.0 (MIT; CSSLab) torch code:
  - get_all_possible_moves (utils.py:740-761): queen+knight pseudo-legal moves
    from every square + white pawn promotions, fixed ordering.
  - board_to_tensor (utils.py:325-374): 18x8x8 planes; black-to-move FENs are
    mirrored before encoding (inference.py:33-38).
  - map_to_category (utils.py:100-108) / create_elo_dict (utils.py:80-93):
    elo bins "<1100"=0, "1100-1199"=1 ... "1900-1999"=10, ">=2000"=11.

Sub-1100 Boss calibration (quest engine spec §3):
  p_T(i) ∝ exp(z_i / T(E)) · 1[i ∈ N_tau(E)]  over legal moves,
  T(E) = 1 + K_T * (1100 - E)/800   (clamped [1, 4])
  tau(E) = 1 - K_tau * (1100 - E)/800 (clamped [0.5, 0.95])
  identity at E >= 1100. Constants K_T, K_tau are pinned in
  BOSS_CALIBRATION_CONSTANTS_JSON until corpus-fitted (see report §3).
"""
from __future__ import annotations

import json
import os
from functools import lru_cache

import chess
import numpy as np
import onnxruntime as ort

MODEL_PATH = os.environ.get("MAIA2_ONNX_PATH",
                            os.path.join(os.path.dirname(__file__), "..", "models", "maia2_rapid_fp32.onnx"))

K_T = 1.0      # temperature slope; OVERRIDDEN by fastapi/models/boss_calibration.json when present
K_TAU = 0.5    # nucleus slope
Q_MOTIF = 0.15 # motif-sharp mixing probability (config, not LLM-generated)


def _load_calibration_json() -> tuple[float, float]:
    """Corpus-fitted constants (Phase 4A) from fastapi/models/boss_calibration.json.
    Falls back to the pinned constants if the file is missing or malformed."""
    path = os.environ.get(
        "BOSS_CALIBRATION_JSON",
        os.path.join(os.path.dirname(__file__), "..", "models", "boss_calibration.json"))
    try:
        with open(path) as f:
            cal = json.load(f)
        return float(cal["K_T"]), float(cal["K_tau"])
    except (OSError, KeyError, ValueError, TypeError):
        return K_T, K_TAU


try:
    FITTED_K_T, FITTED_K_TAU = _load_calibration_json()
    FITTED = (FITTED_K_T, FITTED_K_TAU) != (K_T, K_TAU)
except Exception:  # never let calibration loading break worker startup
    FITTED_K_T, FITTED_K_TAU, FITTED = K_T, K_TAU, False


@lru_cache(maxsize=1)
def all_possible_moves() -> tuple[list[str], dict[str, int]]:
    moves: list[str] = []
    for rank in range(8):
        for file in range(8):
            square = chess.square(file, rank)
            for piece_type in (chess.QUEEN, chess.KNIGHT):
                b = chess.Board(None)
                b.set_piece_at(square, chess.Piece(piece_type, chess.WHITE))
                moves.extend(mv.uci() for mv in b.legal_moves)
    # white pawn promotions (utils.py:379-399: promotion row '7' -> rank 8)
    for file in range(8):
        for piece in ("q", "r", "b", "n"):
            moves.append(f"{chr(ord('a')+file)}7{chr(ord('a')+file)}8{piece}")
    return moves, {mv: i for i, mv in enumerate(moves)}


@lru_cache(maxsize=1)
def elo_bin_index(elo: int) -> int:
    """create_elo_dict/map_to_category port (utils.py:80-108)."""
    if elo < 1100:
        return 0
    if elo >= 2000:
        return 11
    return 1 + (elo - 1100) // 100


def board_to_tensor(board: chess.Board) -> np.ndarray:
    """board_to_tensor port (utils.py:325-374): 18 channels x 8 x 8, float32."""
    t = np.zeros((18, 8, 8), dtype=np.float32)
    piece_types = [chess.PAWN, chess.KNIGHT, chess.BISHOP, chess.ROOK, chess.QUEEN, chess.KING]
    for i, piece_type in enumerate(piece_types):
        for color in (True, False):
            index = i + (0 if color else 6)
            for square in board.pieces(piece_type, color):
                row, col = divmod(square, 8)
                t[index, row, col] = 1.0
    if board.turn == chess.WHITE:
        t[12, :, :] = 1.0
    for i, has_right in enumerate([
        board.has_kingside_castling_rights(chess.WHITE),
        board.has_queenside_castling_rights(chess.WHITE),
        board.has_kingside_castling_rights(chess.BLACK),
        board.has_queenside_castling_rights(chess.BLACK),
    ]):
        if has_right:
            t[13 + i, :, :] = 1.0
    if board.ep_square is not None:
        row, col = divmod(board.ep_square, 8)
        t[17, row, col] = 1.0
    return t


class Maia2Worker:
    """ONNX session wrapper. One instance per worker process."""

    def __init__(self, model_path: str | None = None, intra_op_threads: int = 4):
        opts = ort.SessionOptions()
        opts.intra_op_num_threads = intra_op_threads
        self.sess = ort.InferenceSession(model_path or MODEL_PATH, opts,
                                         providers=["CPUExecutionProvider"])
        _, self.move_index = all_possible_moves()
        self.index_move = {i: mv for mv, i in self.move_index.items()}

    def move_logits(self, fen: str, elo_self: int, elo_oppo: int) -> tuple[np.ndarray, float, list[str]]:
        """Raw policy logits over ALL possible moves + value head + legal uci list.
        Mirrors inference.preprocessing: black-to-move FENs are mirrored first."""
        board = chess.Board(fen)
        mirrored = board.mirror() if board.turn == chess.BLACK else board
        x = board_to_tensor(mirrored)[np.newaxis, ...]
        e1 = np.array([elo_bin_index(elo_self)], dtype=np.int64)
        e2 = np.array([elo_bin_index(elo_oppo)], dtype=np.int64)
        logits, value = self.sess.run(None, {"boards": x, "elo_self": e1, "elo_oppo": e2})
        legal = [mv.uci() for mv in board.legal_moves]
        return logits[0], float(value[0][0] if np.ndim(value[0]) else value[0]), legal

    def sample_move(self, fen: str, elo_self: int, elo_oppo: int,
                    motif_move_uci: str | None = None,
                    rng: np.random.Generator | None = None) -> dict:
        """Sub-1100 calibrated move sampler (spec §3): temperature + top-p on the
        policy logits, with q=0.15 motif-sharp mixing."""
        rng = rng or np.random.default_rng()
        logits, value, legal = self.move_logits(fen, elo_self, elo_oppo)

        # motif-sharp mixing: with probability q, play the pre-verified tactic
        if motif_move_uci is not None and motif_move_uci in legal and rng.random() < Q_MOTIF:
            return {"move_uci": motif_move_uci, "source": "motif_sharp", "value_head": value,
                    "temperature": None, "top_p": None}

        T, tau = self.calibration(elo_self)
        z = np.array([logits[self.move_index[u]] for u in legal], dtype=np.float64)
        p = np.exp(z / T)
        p /= p.sum()
        # top-p nucleus over legal moves
        order = np.argsort(-p)
        cum = np.cumsum(p[order])
        nucleus = order[cum <= tau]
        if len(nucleus) == 0:
            nucleus = order[:1]
        p_n = p[nucleus] / p[nucleus].sum()
        pick = int(rng.choice(nucleus, p=p_n))
        return {"move_uci": legal[pick], "source": "calibrated_sample", "value_head": value,
                "temperature": T, "top_p": tau}

    @staticmethod
    def calibration(elo: int) -> tuple[float, float]:
        if elo >= 1100:
            return 1.0, 1.0
        frac = (1100 - elo) / 800.0
        T = min(4.0, max(1.0, 1.0 + FITTED_K_T * frac))
        tau = min(0.95, max(0.5, 1.0 - FITTED_K_TAU * frac))
        return T, tau


_worker: Maia2Worker | None = None

def get_worker() -> Maia2Worker:
    global _worker
    if _worker is None:
        _worker = Maia2Worker()
    return _worker
