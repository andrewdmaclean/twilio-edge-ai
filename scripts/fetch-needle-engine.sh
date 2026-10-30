#!/usr/bin/env bash
# Install the official Needle 3 engine (libneedle) for the Python package without huggingface_hub,
# whose redirect handling hangs in `needle fetch`. Also copies hf/needle3.cact into the same cache.
# Afterwards run Python Needle with HF_HUB_OFFLINE=1 so its download-counter ping is skipped.
set -euo pipefail
cd "$(dirname "$0")/.."

VERSION=3.3.3
TAG=macosx_11_0_arm64
WHEEL="cactus_needle-${VERSION}-py3-none-${TAG}.whl"
URL="https://huggingface.co/Cactus-Compute/needle3/resolve/main/python/${WHEEL}"
CACHE="$HOME/.cache/cactus-needle/v3/${VERSION}"

mkdir -p "$CACHE" hf
echo "-> $WHEEL"
curl -fL -o "hf/$WHEEL" "$URL"
unzip -p "hf/$WHEEL" needle/libneedle3.dylib > "$CACHE/libneedle.dylib"
cp hf/needle3.cact "$CACHE/needle3.cact"
ls -la "$CACHE"
