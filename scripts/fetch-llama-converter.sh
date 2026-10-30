#!/usr/bin/env bash
# Fetch llama.cpp's Python converters (convert_lora_to_gguf.py, convert_hf_to_gguf.py and the gguf-py package)
# from release b11976 - the same llama.cpp version the Twilio runtime bundle uses - into hf/llama-src/,
# then install gguf-py into the project venv. Sparse checkout: only these paths are downloaded.
set -euo pipefail
cd "$(dirname "$0")/.."

DIR=hf/llama-src
if [ ! -d "$DIR/.git" ]; then
  git clone --depth 1 --branch b11976 --filter=blob:none --sparse \
    https://github.com/ggml-org/llama.cpp "$DIR"
fi
git -C "$DIR" sparse-checkout set --no-cone \
  /convert_lora_to_gguf.py /convert_hf_to_gguf.py /conversion /gguf-py /requirements
.venv/bin/pip install -e "$DIR/gguf-py"

ls "$DIR"
.venv/bin/python -c "import gguf; print('gguf installed from', gguf.__file__)"
.venv/bin/python "$DIR/convert_lora_to_gguf.py" --help | head -3
