#!/usr/bin/env bash
# Download the GGUF builds used for the llamafile route:
#   Falcon-H1-Tiny-90M-Instruct Q4_K_M (official TII, 58.6 MB) -> hf/falcon-tiny-gguf/
#   SmolLM2-135M-Instruct Q4_K_M (bartowski, 105.5 MB)         -> hf/smol-gguf/
set -euo pipefail
cd "$(dirname "$0")/.."

fetch() { # <dir> <url>
  mkdir -p "$1"
  echo "-> $(basename "$2")"
  curl -fL -o "$1/$(basename "$2")" "$2"
}

fetch hf/falcon-tiny-gguf https://huggingface.co/tiiuae/Falcon-H1-Tiny-90M-Instruct-GGUF/resolve/main/Falcon-H1-Tiny-90M-Instruct-Q4_K_M.gguf
fetch hf/smol-gguf https://huggingface.co/bartowski/SmolLM2-135M-Instruct-GGUF/resolve/main/SmolLM2-135M-Instruct-Q4_K_M.gguf

ls -la hf/falcon-tiny-gguf hf/smol-gguf
