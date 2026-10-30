#!/usr/bin/env bash
# Isolated MLX training environment; leaves the existing PyTorch/converter environment alone.
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ ! -x .venv-mlx/bin/python ]]; then
  "${PYTHON:-python3}" -m venv .venv-mlx
fi
.venv-mlx/bin/python -m pip install -r requirements-mlx.txt
.venv-mlx/bin/python -m pip freeze > .venv-mlx/requirements.lock.txt
