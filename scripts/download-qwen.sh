#!/usr/bin/env bash
# Pinned community ONNX export of Qwen/Qwen3-0.6B. CPU Q4; some tensors may remain FP32.
set -euo pipefail
cd "$(dirname "$0")/.."
revision=58ca03a5e7b354b480b1a82b34bde8dc7b854cc0
dir=hf/qwen-0.6B
base="https://huggingface.co/onnx-community/Qwen3-0.6B-ONNX/resolve/$revision"
mkdir -p "$dir/onnx"
for file in config.json tokenizer.json tokenizer_config.json chat_template.jinja onnx/model_q4.onnx; do
  if [ ! -s "$dir/$file" ]; then
    curl -fL --retry 2 --connect-timeout 20 "$base/$file" -o "$dir/$file.part"
    mv "$dir/$file.part" "$dir/$file"
  fi
done
printf '%s\n' "$revision" > "$dir/revision.txt"
