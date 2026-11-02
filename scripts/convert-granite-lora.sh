#!/usr/bin/env bash
# Convert a trained PEFT LoRA adapter (from scripts/convert-mlx-granite-lora.py) to a GGUF adapter that llama.cpp loads
# with --lora on top of IBM's unmodified granite-4.0-350m-Q4_K_M.gguf, then score it on the held-out test set.
# Usage: bash scripts/convert-granite-lora.sh [peft_adapter_dir] [output.gguf]
set -euo pipefail
cd "$(dirname "$0")/.."

ADAPTER=${1:?usage: convert-granite-lora.sh PEFT_ADAPTER_DIR OUT.gguf}
OUT=${2:?usage: convert-granite-lora.sh PEFT_ADAPTER_DIR OUT.gguf}
if [[ -e "$OUT" ]]; then
  echo "Output exists; choose a new adapter path: $OUT" >&2
  exit 1
fi
.venv/bin/python hf/llama-src/convert_lora_to_gguf.py --base hf/granite-4.0-350m --outtype f16 --outfile "$OUT" "$ADAPTER"
ls -la "$OUT"

