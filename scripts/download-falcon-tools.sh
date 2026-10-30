#!/usr/bin/env bash
# Download Falcon-H1-Tiny-Tool-Calling-90M (official TII GGUF, Q4_K_M) into hf/falcon-tools-gguf/
# for the command-parsing eval on llama.cpp.
set -euo pipefail
cd "$(dirname "$0")/.."

DIR=hf/falcon-tools-gguf
REPO=https://huggingface.co/tiiuae/Falcon-H1-Tiny-Tool-Calling-90M-GGUF/resolve/main
mkdir -p "$DIR"
curl -fL -o "$DIR/Falcon-H1-Tiny-Tool-Calling-90M-Q4_K_M.gguf" "$REPO/Falcon-H1-Tiny-Tool-Calling-90M-Q4_K_M.gguf"
ls -la "$DIR"
