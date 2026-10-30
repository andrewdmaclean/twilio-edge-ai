#!/usr/bin/env bash
# Download SmolLM2-135M-Instruct full-precision weights (Transformers format, ~270 MB) into hf/smollm2-135m-instruct/
# so scripts/finetune-lfm-games.py can fine-tune it with --base-model hf/smollm2-135m-instruct.
set -euo pipefail
cd "$(dirname "$0")/.."

DIR=hf/smollm2-135m-instruct
REPO=https://huggingface.co/HuggingFaceTB/SmolLM2-135M-Instruct/resolve/main
mkdir -p "$DIR"
for f in config.json generation_config.json model.safetensors tokenizer.json tokenizer_config.json special_tokens_map.json; do
  echo "-> $f"
  curl -fL -o "$DIR/$f" "$REPO/$f"
done
ls -la "$DIR"
