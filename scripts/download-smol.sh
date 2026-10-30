#!/usr/bin/env bash
# Download SmolLM2-<size>-Instruct (q4 ONNX + tokenizer/configs) into hf/smol (135M) or hf/smol-<size>.
# Usage: bash scripts/download-smol.sh [135M|360M]
set -euo pipefail
cd "$(dirname "$0")/.."

SIZE="${1:-135M}"
BASE="https://huggingface.co/HuggingFaceTB/SmolLM2-${SIZE}-Instruct/resolve/main"
DIR=hf/smol
[ "$SIZE" != "135M" ] && DIR="hf/smol-${SIZE}"
FILES="config.json generation_config.json tokenizer.json tokenizer_config.json special_tokens_map.json onnx/model_q4.onnx"

mkdir -p "$DIR/onnx"
for f in $FILES; do
  echo "-> $f"
  curl -fL -o "$DIR/$f" "$BASE/$f"
done

ls -la "$DIR" "$DIR/onnx"
