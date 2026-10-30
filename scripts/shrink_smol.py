"""Quantize the parts of SmolLM2's model_q4.onnx that the stock export leaves in fp32.

The stock q4 export keeps the tied embedding table (49152 x 576, 113 MB) in fp32, and the
lm_head reads it through a runtime Transpose, which ORT constant-folds into a second fp32 copy.
This script:
  1. folds that Transpose offline so lm_head is a plain MatMul on a constant,
  2. block-quantizes the lm_head MatMul (-> MatMulNBits) and the embedding Gather
     (-> GatherBlockQuantized) to `--bits`, leaving the existing 4-bit layers untouched.

Usage: .venv/bin/python scripts/shrink_smol.py [--src PATH] [--bits 4] [--block 32] [--out PATH]
"""

import argparse
import logging

import numpy as np
import onnx
from onnx import numpy_helper
from onnxruntime.quantization.matmul_nbits_quantizer import DefaultWeightOnlyQuantConfig, MatMulNBitsQuantizer

SRC = "hf/smol/onnx/model_q4.onnx"
EMBED = "model.embed_tokens.weight"


def fold_lm_head_transpose(model: onnx.ModelProto) -> None:
    g = model.graph
    inits = {t.name: t for t in g.initializer}
    for node in list(g.node):
        if node.op_type == "Transpose" and node.input[0] == EMBED:
            w = numpy_helper.to_array(inits[EMBED])
            folded = numpy_helper.from_array(np.ascontiguousarray(w.T), node.output[0])
            g.initializer.append(folded)
            g.node.remove(node)
            print(f"folded {node.name}: {list(w.shape)} -> {list(w.T.shape)} as {node.output[0]}")
            return
    raise SystemExit("lm_head Transpose not found; model layout differs from expected")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", default=SRC)
    ap.add_argument("--bits", type=int, default=4, choices=(4, 8))
    ap.add_argument("--block", type=int, default=32)
    ap.add_argument("--out", default=None)
    args = ap.parse_args()
    out = args.out or args.src.replace("model_q4.onnx", f"model_q4_e{args.bits}.onnx")

    logging.basicConfig(level=logging.WARNING)
    model = onnx.load(args.src)
    fold_lm_head_transpose(model)

    config = DefaultWeightOnlyQuantConfig(
        block_size=args.block,
        is_symmetric=True,
        bits=args.bits,
        op_types_to_quantize=("MatMul", "Gather"),
        quant_axes=(("MatMul", 0), ("Gather", 1)),
    )
    quant = MatMulNBitsQuantizer(model, algo_config=config)
    quant.process()
    onnx.save(quant.model.model, out)

    from collections import Counter

    m = onnx.load(out)
    ops = Counter(n.op_type for n in m.graph.node)
    print("ops:", {k: ops[k] for k in ("MatMulNBits", "GatherBlockQuantized", "MatMul", "Gather", "Transpose")})
    import os

    print(f"wrote {out}: {os.path.getsize(out) / 1e6:.1f} MB")


if __name__ == "__main__":
    main()
