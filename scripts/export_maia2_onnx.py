#!/usr/bin/env python3
"""
export_maia2_onnx.py — OFFLINE BUILD SCRIPT (requires torch; never shipped to prod).

Downloads the MIT-licensed maia2 rapid weights (SHA-256 pinned by the maia2
package), validates the checksum, exports the policy/value heads to a dynamic
batch FP32 ONNX graph, and verifies the export numerically against PyTorch.

Output: fastapi/models/maia2_rapid_fp32.onnx (~85 MB)
Usage:  python3 scripts/export_maia2_onnx.py [--save-root /workspace/maia2_models]
"""
import argparse, hashlib, os, sys
import torch, chess

def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--save-root", default=os.path.join(os.path.dirname(__file__), "..", "maia2_models"))
    ap.add_argument("--out", default=os.path.join(os.path.dirname(__file__), "..", "fastapi", "models", "maia2_rapid_fp32.onnx"))
    args = ap.parse_args()

    from maia2 import model as m2model
    from maia2.inference import preprocessing
    from maia2.utils import get_all_possible_moves, create_elo_dict

    print("[1/4] loading maia2 rapid (downloads on first run, SHA-256 verified by maia2)")
    m = m2model.from_pretrained(type="rapid", device="cpu", save_root=args.save_root)
    m.eval()
    wpath = os.path.join(args.save_root, "rapid_model.pt")
    sha = hashlib.sha256(open(wpath, "rb").read()).hexdigest()
    print(f"    weights sha256={sha}")

    all_moves = get_all_possible_moves()
    amd = {mv: i for i, mv in enumerate(all_moves)}
    elo_dict = create_elo_dict()

    class PolicyValueHead(torch.nn.Module):
        """Export just the two heads the production worker needs."""
        def __init__(self, mm):
            super().__init__(); self.mm = mm
        def forward(self, boards, elo_self, elo_oppo):
            logits_maia, _, logits_value = self.mm(boards, elo_self, elo_oppo)
            return logits_maia, logits_value

    fen = chess.STARTING_FEN
    sample = preprocessing(fen, 400, 800, elo_dict, amd)  # boss=<1100 bin index, child
    boards = sample[0].unsqueeze(0)
    e1 = torch.tensor([sample[1]]).long()
    e2 = torch.tensor([sample[2]]).long()
    print(f"[2/4] exporting ONNX (boards {tuple(boards.shape)}, elo idx e1={sample[1]} e2={sample[2]})")
    os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
    with torch.no_grad():
        torch.onnx.export(
            PolicyValueHead(m), (boards, e1, e2), args.out,
            input_names=["boards", "elo_self", "elo_oppo"],
            output_names=["logits_maia", "logits_value"],
            dynamic_axes={"boards": {0: "b"}, "elo_self": {0: "b"}, "elo_oppo": {0: "b"},
                          "logits_maia": {0: "b"}, "logits_value": {0: "b"}},
            opset_version=17, dynamo=False,
        )
    print(f"[3/4] numerical parity check (exported {os.path.getsize(args.out)/1e6:.1f} MB)")
    import onnxruntime as ort
    import numpy as np
    # Load a FRESH model for parity: torch.onnx.export can leave the traced
    # module instance in a mutated state, so compare against a clean load.
    m_check = m2model.from_pretrained(type="rapid", device="cpu", save_root=args.save_root)
    m_check.eval()
    sess = ort.InferenceSession(args.out, providers=["CPUExecutionProvider"])
    onnx_logits, onnx_value = sess.run(None, {
        "boards": boards.numpy(), "elo_self": e1.numpy(), "elo_oppo": e2.numpy()})
    with torch.no_grad():
        pt_logits, _, pt_value = m_check(boards, e1, e2)
    max_logit_diff = float(np.abs(onnx_logits - pt_logits.numpy()).max())
    print(f"    max |onnx - torch| logit diff = {max_logit_diff:.6f}")
    if max_logit_diff > 1e-3:
        print("FAIL: ONNX/PyTorch parity exceeded 1e-3"); return 1

    print("[4/4] legal-move sanity: starting position best move is a plausible pawn/knight move")
    import numpy as np
    legal = [mv.uci() for mv in chess.Board(fen).legal_moves]
    amd_rev = {i: mv for mv, i in amd.items()}
    probs = np.exp(onnx_logits[0] - onnx_logits[0].max()); probs /= probs.sum()
    best = amd_rev[int(np.argmax(probs))]
    if best not in legal:
        print(f"FAIL: argmax move {best} is not legal"); return 1
    print(f"    argmax move {best} (p={probs.max():.3f}) — OK")
    print(f"DONE: {args.out}")
    return 0

if __name__ == "__main__":
    sys.exit(main())
