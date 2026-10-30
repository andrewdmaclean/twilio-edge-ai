#!/usr/bin/env bash
# Run locally to fetch the Transformers checkpoint used for LoRA training.
# This is a one-time developer-machine download; Twilio Functions never use Hugging Face.
set -euo pipefail
cd "$(dirname "$0")/.."
HF="$PWD/.venv/bin/hf"
if [[ ! -x "$HF" ]]; then
  echo "Missing .venv/bin/hf; create the project virtual environment first." >&2
  exit 1
fi
mkdir -p hf/lfm2.5-350m
"$HF" download LiquidAI/LFM2.5-350M --local-dir hf/lfm2.5-350m
