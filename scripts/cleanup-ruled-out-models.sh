#!/usr/bin/env bash
# One-off cleanup (2026-10-29): remove models ruled out for the games (LFM: license; SmolLM2: too weak;
# Falcon-H1-Tiny: license needs review; Qwen leftovers) and the npm, pip and Hugging Face download caches.
# Keeps Granite, the llama.cpp bundle and converter, Needle, .venv and node_modules.
set -euo pipefail
cd "$(dirname "$0")/../hf"

for d in lfm-230M lfm-350M lfm-350M-cactus-int4 lfm2.5-350m-cactus-int4.zip lfm2.5-350m lfm-game-tools-lora \
         liquid350-gguf liquid350-iq smol smol-gguf smol360-gguf falcon-tiny-gguf qwen-0.6B granite-games-lora-smoke; do
  if [ -e "$d" ]; then echo "removing hf/$d ($(du -sh "$d" | cut -f1))"; rm -rf "$d"; fi
done

echo "removing ~/.cache/huggingface"
rm -rf ~/.cache/huggingface
../.venv/bin/pip cache purge
npm cache clean --force

echo "left in hf/:"
ls
df -h ~ | tail -1
