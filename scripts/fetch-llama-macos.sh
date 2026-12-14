#!/usr/bin/env bash
# Official llama.cpp b11976 build for Apple Silicon (Metal), for running Twilio Edge AI locally: hf/llama-macos/llama-server
set -euo pipefail
cd "$(dirname "$0")/.."
BUILD=b11976; OUT=hf/llama-macos
[ -x "$OUT/llama-server" ] && { echo "$OUT/llama-server already here"; exit 0; }
mkdir -p "$OUT"; TMP=$(mktemp -d)
curl -fL -o "$TMP/llama.tgz" "https://github.com/ggml-org/llama.cpp/releases/download/$BUILD/llama-$BUILD-bin-macos-arm64.tar.gz"
tar xzf "$TMP/llama.tgz" -C "$TMP"
cp -R "$TMP/llama-$BUILD/." "$OUT/"; rm -rf "$TMP"
echo "ready: $OUT/llama-server"
