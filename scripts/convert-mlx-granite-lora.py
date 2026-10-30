#!/usr/bin/env python3
"""Convert attention-only MLX LoRA tensors to PEFT layout for llama.cpp's GGUF adapter converter.

MLX: x @ A[in,r] @ B[r,out] * scale. PEFT uses A[r,in], B[out,r], alpha/r == scale.
The original HF attention parameter names are shared by MLX and Transformers for this model.
"""
import argparse
import json
import re
from pathlib import Path

import numpy as np
from safetensors.numpy import load_file, save_file


def convert(source, config):
    rank = config["lora_parameters"]["rank"]
    output = {}
    pairs = {}
    for key, value in source.items():
        match = re.fullmatch(r"(model\.layers\.\d+\.self_attn\.(?:q_proj|v_proj))\.lora_([ab])", key)
        if not match or value.ndim != 2:
            raise ValueError("Unexpected adapter tensor: " + key)
        if not np.isfinite(value).all():
            raise ValueError("Non-finite adapter tensor: " + key)
        name, side = match.groups()
        if value.shape[1 if side == "a" else 0] != rank:
            raise ValueError("LoRA rank mismatch: " + key)
        pairs.setdefault(name, set()).add(side)
        output[f"base_model.model.{name}.lora_{side.upper()}.weight"] = np.ascontiguousarray(value.T.astype(np.float32))
    if not pairs or any(sides != {"a", "b"} for sides in pairs.values()):
        raise ValueError("Missing LoRA A/B pair")
    return output


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("adapter")
    parser.add_argument("--output", required=True)
    args = parser.parse_args()
    source = Path(args.adapter)
    output = Path(args.output)
    if (output / "adapter_model.safetensors").exists() or (output / "adapter_config.json").exists():
        raise SystemExit("PEFT output exists; choose a new --output directory")
    output.mkdir(parents=True, exist_ok=True)
    config = json.loads((source / "adapter_config.json").read_text())
    weights = load_file(str(source / "adapters.safetensors"))
    converted = convert(weights, config)
    rank = config["lora_parameters"]["rank"]
    peft = {"peft_type": "LORA", "task_type": "CAUSAL_LM", "inference_mode": True,
            "base_model_name_or_path": config["model"], "r": rank,
            "lora_alpha": config["lora_parameters"]["scale"] * rank,
            "lora_dropout": config["lora_parameters"]["dropout"],
            "target_modules": ["q_proj", "v_proj"], "bias": "none", "fan_in_fan_out": False,
            "use_rslora": False, "use_dora": False}
    save_file(converted, str(output / "adapter_model.safetensors"))
    (output / "adapter_config.json").write_text(json.dumps(peft, indent=2) + "\n")
    print(json.dumps({"output": str(output.resolve()), "tensors": len(converted),
                      "rank": rank, "alpha": peft["lora_alpha"]}))


if __name__ == "__main__":
    main()
