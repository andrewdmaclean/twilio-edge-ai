#!/usr/bin/env bash
# Download Falcon-H1-Tiny-90M-Instruct (onnx-community ONNX export) into hf/falcon-tiny.
# Both q4 (fp32 activations, safest on WASM CPU) and q4f16 (smaller, fp16 KV cache) are fetched.
set -euo pipefail
cd "$(dirname "$0")/.."

BASE=https://huggingface.co/onnx-community/Falcon-H1-Tiny-90M-Instruct-ONNX/resolve/main
DIR=hf/falcon-tiny
FILES="config.json generation_config.json tokenizer.json tokenizer_config.json chat_template.jinja
onnx/model_q4.onnx onnx/model_q4.onnx_data onnx/model_q4f16.onnx onnx/model_q4f16.onnx_data"

mkdir -p "$DIR/onnx"
for f in $FILES; do
  echo "-> $f"
  curl -fL -o "$DIR/$f" "$BASE/$f"
done

ls -la "$DIR" "$DIR/onnx"
