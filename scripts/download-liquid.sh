#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
size="${1:-230M}"
case "$size" in 230M|350M) ;; *) echo 'Use 230M or 350M' >&2; exit 1;; esac
dir="hf/lfm-${size}"
base="https://huggingface.co/LiquidAI/LFM2.5-${size}-ONNX/resolve/main"
mkdir -p "$dir/onnx"
for file in config.json tokenizer.json tokenizer_config.json onnx/model_q4.onnx onnx/model_q4.onnx_data; do
  if [ ! -s "$dir/$file" ]; then
    curl -fL --retry 2 --connect-timeout 20 "$base/$file" -o "$dir/$file.part"
    mv "$dir/$file.part" "$dir/$file"
  fi
done
