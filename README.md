# Twilio LLM

Running a small language model (Granite-4.0-350M) **inside a Twilio Function**, with no outside AI service:
native llama.cpp in the Function, weights as protected assets, every call under the 10-second limit.

## What is here

- `runtime/twilio/`: the in-Function runtime. `engine.cjs` starts llama-server from `/tmp` in resumable steps and
  pre-caches prompts; `loader.cjs` fetches the model, adapters and llama.cpp bundle from protected assets;
  `bundle.cjs` packs code into one Function file; `sync.cjs` is a dependency-free Sync REST client and token signer.
- `scripts/guided-decode.cjs`: grammar-guided decoding where code types forced text, so structured output (JSON,
  tool calls) costs one model pass per real choice (2-9 passes instead of 16-34 tokens on Twilio's CPU), with a
  time budget and exact resume across calls.
- Fine-tuning on a Mac: `scripts/setup-granite-mlx.sh`, `scripts/train-granite-mlx.py` (MLX LoRA),
  `scripts/convert-mlx-granite-lora.py` and `scripts/convert-granite-lora.sh` (to a GGUF adapter llama.cpp loads).
- `experiments/system-prompt-bench/`: what base Granite 350M does with only a system prompt (8 everyday tasks,
  prompt only vs enforced JSON vs more examples). Run `npm run bench:system-prompt -- <llama-server>`.
- `experiments/twilio-*`: measured runtime experiments inside real Functions (memory, speed, cold start).
- `docs/`: model selection, benchmarks and fine-tuning notes, including results from the retired game demos.

Measured on Twilio (512 MB, node24): one llama-server with Granite Q4_K_M and a LoRA adapter uses ~490 MB;
structured replies take 1-5 s with guided decoding; a cold container needs ~35 s of resumable warm-up calls.

Tests: `npm test` (JavaScript) and `npm run test:python` (MLX). Credentials go in `.env` (see `.env.example`).
