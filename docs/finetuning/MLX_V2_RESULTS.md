# Aligned Granite MLX run — 2026-10-29

The command-only LoRA is trained, converted, loaded and locally tested. Keep the default base preview as the rollback path. The adapter substantially improves the measured command fixtures, but it is still an experiment: rematch requests, some chat, and relative repositioning remain weaknesses, and Pip's dialogue regressed.

The original assignment is [AGENT_HANDOFF.md](AGENT_HANDOFF.md). Its original snapshot predates this migration. Nothing was deployed to Twilio or published.

## What ran

- Base: original `hf/granite-4.0-350m/model.safetensors`, SHA256 `21bc1ccaf0eb6a8a503addd93cb7422df71129de0a641a5525e4a665813b6dfc`.
- Inference base: original Q4_K_M GGUF, SHA256 `771c588a49607f274a2bba3185733607ebe6f74b996ab90e2d6bee0d98bcec52`.
- Environment: Apple M3, 16 GB, Python 3.9.6, MLX 0.29.3, mlx-lm 0.29.1. Installation is isolated in `.venv-mlx`; tested package versions are in `requirements-mlx.txt`, with the resolved environment lock in `.venv-mlx/requirements.lock.txt`.
- Data: immutable `hf/game-training-v2.1`, contract `phone-arcade-v2`. The earlier `hf/game-training-v2` snapshot and all old data/results/adapters remain preserved.
- Training: 2,882 command examples, rank 16, attention q/v projections in all 28 layers, scale 2, dropout .05, LR 2e-4, BF16 model, batch 4, accumulation 4. 724 minibatches / 181 optimizer updates, approximately one pass.
- Timing: aligned trial 27.8 seconds; full pass including setup and validation **968.2 seconds (16.1 minutes)**. Peak MLX allocation **3.45 GB**. The original 2–5 minute estimate was optimistic.
- Final adapter: `hf/game-training-v2.1/commands.gguf`, 2,989,632 bytes, SHA256 `66e0e1c8d050cc8b049adb25cd6b4c585046f5c01fbee97c02ff4c4ceda30a6e`.

The MLX progress logger counts supervised reply tokens. Those rates cannot be compared directly with a trainer that reports all input tokens. This dataset contains 683,997 input-plus-reply tokens and 77,895 supervised reply tokens.

## Matched measurements

Both models used the **same compact v2 prompts**, input fixtures, grammar, decoding settings and seed 350. Native llama.cpp b11976 used Metal, one CPU thread and context 2,048. These figures do not compare against the older, longer default preview prompt. The adapter was also tested separately under the actual managed CPU llamafile preview.

| Fixture | Base | Adapter |
| --- | ---: | ---: |
| Generated validation, strict calls | 67/231 (29.0%) | 228/231 (98.7%) |
| Generated validation, default-equivalent calls | 82/231 (35.5%) | 228/231 (98.7%) |
| Reserved phrasing, strict calls | 19/54 (35.2%) | 43/54 (79.6%) |
| Reserved phrasing, default-equivalent calls | 20/54 (37.0%) | 43/54 (79.6%) |
| Reserved phrasing, identical game outcomes | 35/54 | 47/54 |

`adjust.distance` null/omitted and explicit 1 are equivalent only in the default-equivalent metric. Strict matching retains the canonical null target. Grammar produced complete tool calls for every command fixture with both models; that format validity does not establish semantic accuracy.

Generated validation reuses phrasing templates on separate scenario families, so its high score overstates broad language generalization. The 54 reserved utterances are a small, frozen phrasing check, including six added adjustment/context cases. They were reserved before training; live smoke commands and in-context demonstrations are not labelled unseen tests. The separate `test` split remains unevaluated for model selection.

The adapter executed no actions on validation/fresh fixtures whose expected result was no action. It still made one **wrong executed edit** on a fresh action request: “Reposition that fan above the bucket” became a one-cell upward adjustment. Do not interpret the no-action count as proof of safety or perfect gameplay.

Results: [matched comparison](../benchmarks/game-training-v2.1-comparison.json), [base rows](../benchmarks/game-training-v2.1-base-metal.json), [adapter rows](../benchmarks/game-training-v2.1-adapter-metal.json), [managed live checks](../benchmarks/game-training-v2.1-live.json). Partial/supplemental CPU runs are preserved separately; the matched comparison uses the two Metal reports.

## Contract and data migration

`scripts/training-contract.cjs` is the shared, versioned compact prompt. `command-prompt.cjs`, generation and evaluation use it; the default preview retains its older base prompt until explicitly configured. Machine prompts include the real goal, fixed/placed parts, inventory and last run. All input messages are retained and only the final assistant answer is supervised. The tokenizer checks an exact generation prefix and refuses truncation.

The new generator includes current `adjust` directions/defaults, missing slots, relative repositioning, fixed/inventory/bounds/occupied rejections, reruns, removed inventory, negation and chat. The same pronoun utterance occurs on different boards with different targets. Deduplication includes all prompt context; family splitting precedes expansion. An initial coverage bug that removed generic Tank tools through holdout precedence was corrected before training.

| Split | Commands | Pip trajectories | Verified puzzles |
| --- | ---: | ---: | ---: |
| Train | 2,882 | 218 | 54 |
| Validation | 231 | 51 | 2 |
| Test | 326 | 20 | 4 |
| Reserved phrasing | 54 | 0 | 0 |

Only **commands** were trained. Pip supervision uses current fire-or-move JSON, the real observation builder, grounded pre-action teacher replies and `match.js` outcomes. Offline teachers are not used in the runtime. Puzzle rows support only ball-to-bucket; all 60 retained layouts fail initially and win after their concrete tool-executable witnesses. `verified-puzzle.cjs` rejects unsupported goals, malformed layouts, trivial wins, unavailable edits and unsuccessful witnesses. The generator has limited solution diversity and very small puzzle holdouts.

The [data manifest](game-training-v2.1-manifest.json) records source/data hashes and families. The [verification report](game-training-v2.1-verification.json) verifies saved hashes, split isolation, exact runtime prompts, real match labels and every puzzle witness.

Measured training lengths, using the actual Granite tokenizer and chat template:

| Job | p50 | p95 | Maximum | Over 256 | Over 512 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Machine commands | 295.5 | 310 | 325 | 1,872 | 0 |
| Tank commands | 127 | 131 | 131 | 0 | 0 |
| Pip | 621 | 752 | 829 | 218 | 166 |
| Verified puzzles | 181 | 183 | 184 | 0 | 0 |

The selected command limit is 512 throughout tokenization, training and manifests. Pip needs a measured limit of 1,024 if trained later. Full per-task/split details are in `hf/game-training-v2.1/token-audit/token-audit.json`.

## Local loading and checks

An isolated adapter preview was started at http://localhost:3002. The existing base preview on port 3001 was left running. To reproduce the adapter preview when port 3002 is free:

```sh
UI_PORT=3002 PREVIEW_LORA=hf/game-training-v2.1/commands.gguf \
  PREVIEW_COMMAND_PROMPT=phone-arcade-v2 npm run ui
```

Both settings matter: this adapter was trained with the compact v2 contract. Unset both for the default base-only path. `/api/preview` reports base/adapter paths and hashes, prompt version, configuration versus loaded status, and runtime settings. External `LLAMA_URL` metadata stays unknown unless its owner supplies `PREVIEW_EXTERNAL_METADATA`; reported identity is distinguished from managed loading. Local `PREVIEW_LORA` cannot falsely identify an external server's adapter.

The real managed llamafile loaded the adapter and passed all three sequential checks: machine placement/nudge/distance/reposition/removal; Pip firing and movement without repeated failed shots; and two-client mock Sync, room isolation, reconnect and simulator-confirmed puzzle success. Unit coverage also checks variable `fixedCount` across state, inventory rendering, execution and model context.

```sh
npm test
.venv/bin/python -m unittest discover -s tests -p 'test_mlx_*.py'
node scripts/verify-game-training-v2.cjs hf/game-training-v2.1
node scripts/check-preview-adapter.cjs NEW-live-report.json
```

Conversion now takes explicit output paths and refuses overwrites. MLX-to-PEFT conversion transposes q/v matrices and preserves effective scale; matrix parity, unsupported tensors, incomplete pairs and non-finite weights are checked.

## Limits and next work

- **Pip dialogue is not ready for promotion.** On 51 held-out trajectory states, base selected 51 moves; the command adapter selected 39 moves and 12 fires. All were legal and completed, with no known failed shot repeated. However, 24 adapter replies described movement as already completed (“You are now…” / “You've moved…”). This is a dialogue regression. There were zero applicable same-angle miss-correction decisions in this sample, so it does not prove learned correction. A live hit is smoke evidence, not strategy validation. Add focused boundary/correction trajectories and train/evaluate Pip separately before using the command adapter as a general opponent improvement.
- Tank rematch and informational-chat paraphrases have sparse training coverage. Improve coverage using new families without adding the evaluated reserved phrasings to training.
- The first full run seeded MLX but **did not seed NumPy's shuffle**, and calculated cross entropy in BF16 before casting. Its source is preserved in `hf/game-training-v2.1/full/train-source.py`; its low/zero logged losses are not robust precision measurements. Subsequent training seeds both generators and calculates loss in FP32, excluding padding. A new 20-step corrected trial passed (41.95 seconds, peak 3.08 GB, finite losses, full/reduced loss difference under 0.000001). This corrected trial did not replace the full adapter.
- MLX's stock batching drops the final two length-sorted rows at batch size four; rounding accumulation repeats a few batches. This was an approximate pass. Exact remainder handling remains to improve for future experiments.
- Puzzle supervision is verified offline only. No puzzle model was trained, and there is no model-generated campaign, new-puzzle phone command or variable-layout lifecycle through mock Sync. Explicit fixed-count metadata and validation are preparatory work, not that lifecycle.
- SMS/voice integration, real Twilio Sync, deployment, publishing and browser visual review remain outside the completed local checks. Base weights and the original preview remain available for rollback.

Future runs use `scripts/setup-granite-mlx.sh`, a new dataset/output directory, `--audit-only`, a short trial and matched evaluation before promotion. `scripts/train-granite-mlx.py` requires an explicit output directory. Preserve all old reports; the converter and evaluator refuse overwriting their outputs.
