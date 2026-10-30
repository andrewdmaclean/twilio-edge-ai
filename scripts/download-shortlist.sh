#!/usr/bin/env bash
# Download the shortlist for the Twilio speed/quality bake-off into hf/shortlist/.
# Publisher-official files only (all Apache-2.0):
#   IBM Granite-4.0-350M Q4_K_M (237 MB)      ibm-granite/granite-4.0-350m-GGUF
#   IBM Granite-4.0-H-350M Q4_K_M (223 MB)    ibm-granite/granite-4.0-h-350m-GGUF
#   Qwen3-0.6B Q8_0 (639 MB)                  Qwen/Qwen3-0.6B-GGUF  (only official quant; we
#                                             requantize it to 4-bit locally with llama-quantize)
set -euo pipefail
cd "$(dirname "$0")/.."
DIR=hf/shortlist
mkdir -p "$DIR"

get() { # <repo> <file>
  if [ -s "$DIR/$2" ]; then echo "have $2"; return; fi
  echo "-> $2"
  curl -fL -o "$DIR/$2" "https://huggingface.co/$1/resolve/main/$2"
}

get ibm-granite/granite-4.0-350m-GGUF granite-4.0-350m-Q4_K_M.gguf
get ibm-granite/granite-4.0-h-350m-GGUF granite-4.0-h-350m-Q4_K_M.gguf
get Qwen/Qwen3-0.6B-GGUF Qwen3-0.6B-Q8_0.gguf

ls -la "$DIR"
df -h ~ | tail -1
