# Game-model fine-tuning

The playable local runtime now uses **Granite-4.0-350M** for command parsing and Pip's decisions/replies. Training data and tooling have not yet been migrated to all current gameplay contracts. The managed preview currently loads the base GGUF without a LoRA adapter.

Start with [the current agent handoff](AGENT_HANDOFF.md) for the required data/prompt/trainer/evaluation/loading work, acceptance checks and runnable verification commands. [The checked-in audit](handoff-audit.json) records current source/data hashes and coverage; regenerate a read-only report with `node scripts/audit-game-training.cjs`.

Current runtime contracts include machine adjustment and board context, Pip fire-or-move JSON with recent action history, and simulator-backed gameplay. Puzzle layouts in the live preview are still authored. The existing Granite datasets and MLX prepared data do not cover these contracts completely; do not treat an old training run as an evaluated adapter for this runtime.

## Historical LFM experiment

The notes below preserve the earlier LFM experiment. Model choice, local files, CPU/GPU availability, dataset counts, schemas and conversion support should be rechecked before reuse. These are not the active Granite training instructions.


This first tuning pass targets **correct game tool calls**. It uses the instruction-tuned `LiquidAI/LFM2.5-350M` checkpoint with a LoRA adapter. It does not tune game narration yet; that needs a separately reviewed set of grounded scene-to-reply examples.

The generated dataset has 63 training and 13 validation conversations across Tiny Tanks and Incredible Machine. It teaches LFM's documented `<|tool_call_start|>…<|tool_call_end|>` format. The 20 commands from the comparison fixture are kept out of training. The validation split is deterministic. Synthetic paraphrases are deliberately simple and should be expanded with real player phrasing before treating the score as robust.

Liquid recommends LoRA SFT for adapting LFM2.5, and its model card identifies the original `LFM2.5-350M` checkpoint as the fine-tuning source. The local inference model is a separate Q4_K_M GGUF. [Liquid model card](https://huggingface.co/LiquidAI/LFM2.5-350M), [tool-use format](https://docs.liquid.ai/lfm/key-concepts/tool-use).

## Prepare

The workspace already has the LFM tokenizer, Transformers, and CPU PyTorch. This environment cannot access Apple Metal, so the training script uses CPU. It needs the full Transformers checkpoint, which is not present yet; the current local model is GGUF/ONNX and is not a suitable LoRA training checkpoint.

Run these commands on the developer machine:

```sh
python3 scripts/build-lfm-game-data.py
.venv/bin/pip install -r requirements-finetune.txt
bash scripts/download-lfm-finetune-base.sh
```

The download is about 700 MB and goes into the gitignored `hf/lfm2.5-350m/` directory. It is a one-time local developer download. No Function contacts Hugging Face.

## Train

```sh
.venv/bin/python scripts/finetune-lfm-games.py
```

Defaults: 5 epochs, rank-8 LoRA on linear layers, batch size 1, gradient accumulation 8, max sequence length 1024. It trains only on assistant completions, evaluates once per epoch, and saves the adapter under gitignored `hf/lfm-game-tools-lora/`.

The current environment is CPU-only and has limited free disk, so training may be slow. The fine-tuned adapter has not yet been converted to a llama.cpp-compatible GGUF or tested with LFM2.5's hybrid architecture. Do not deploy it until local conversion and tool-call evaluation pass. Keep the existing Q4 base model as the comparison baseline.
