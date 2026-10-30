#!/usr/bin/env bash
# Download IBM's official full-precision Granite-4.0-350M (Transformers format, ~717 MB) into hf/granite-4.0-350m/
# as the base for LoRA fine-tuning. Includes model.sig, IBM's signature for model.safetensors.
set -euo pipefail
cd "$(dirname "$0")/.."

DIR=hf/granite-4.0-350m
REPO=https://huggingface.co/ibm-granite/granite-4.0-350m/resolve/main
mkdir -p "$DIR"
for f in config.json generation_config.json chat_template.jinja tokenizer.json tokenizer_config.json \
         special_tokens_map.json vocab.json merges.txt model.sig model.safetensors; do
  if [ -s "$DIR/$f" ]; then echo "have $f"; continue; fi
  echo "-> $f"
  curl -fL -o "$DIR/$f" "$REPO/$f"
done
ls -la "$DIR"
df -h ~ | tail -1
