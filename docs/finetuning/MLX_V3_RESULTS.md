# Balanced command training and TWILL — work in progress

Updated 2026-10-29. The user approved a balanced command training experiment, more training, and renaming the opponent to **TWILL**. The prior [v2 measurements](MLX_V2_RESULTS.md), datasets and adapters are preserved.

## Implemented

- The active UI, model prompt, game narration, model errors, activity labels and debug panel use TWILL. Historical benchmark records retain their original names.
- `scripts/game-model.cjs` routes player parsing to the configured command adapter and TWILL to a separate base-only managed model. Metadata exposes both identities and loading states. Without an adapter, the base preview can share a server. External identities remain explicitly unknown/reported.
- The command prompt remains `phone-arcade-v2`, so the principal experiment changes training coverage rather than the serialization contract.
- `hf/game-training-v3` is immutable. The original 54 reserved fixtures are byte-for-byte unchanged. Another 100 authored commands were reserved before training; their hash is `2abe3ef181a6bf424aaeaec29359f9a07db42c9011f9058a8fab2360a2ed53ec`. They are an agent-authored holdout, not an independent human study.
- Training has 1,573 rows: common tools were capped by missing-slot/applied strata; varied rare-intent and contrast examples were added. Tanks now has 207 fire, 153 move, 66 new-match, 77 chat/negation and 21 clarification examples. Machine has 207 place, 274 adjust, 170 remove, 146 run, 200 chat/negation and 52 clarification examples. Prefix variations do not constitute independent scenario families.
- Contrast families distinguish directional nudges from anchor-relative placement, action requests from informational questions, and partial commands from chat. Exact reserved utterances are excluded across board contexts.
- `scripts/mlx_batches.py` includes every row in each epoch. Masked dummy rows/batches complete batching and accumulation; they introduce no training targets. Both NumPy and MLX are seeded 350; loss is calculated in FP32 over the final assistant completion only.
- The 20-step trial passed in 33.7 seconds, peak 3.26 GB. Full/reduced loss differed by less than 0.000001. Maximum command length is 325; the explicit training limit remains 512.
- `scripts/review-command-disagreements.cjs` produces an offline review queue with exact fixture hashes and unreviewed labels. It executes no game actions and never changes training automatically. The base/previous-adapter development comparison produced 192 review candidates.

## Running experiment

The full run is **three epochs**, retaining the rank-16 q/v, scale-2, dropout-.05, LR-2e-4 baseline. Each epoch is 396 minibatches / 99 optimizer updates. Paths:

- Training: `hf/game-training-v3/full/{plan.json,metrics.jsonl}`; original trainer source is preserved beside them.
- Epoch weights: `0000396_adapters.safetensors`, `0000792_adapters.safetensors`, `0001188_adapters.safetensors`.
- Checkpoint conversion/evaluation: `scripts/evaluate-training-checkpoints.cjs`; progress in `hf/game-training-v3/checkpoint-progress.json`.
- Selection policy: highest **validation semantic accuracy**; ties prefer fewer wrong executed actions, then strict accuracy, then earlier epoch. The 54 old reserved cases, 100 new cases and separate test split cannot select the checkpoint.
- Selection output: `hf/game-training-v3/checkpoint-selection.json`, then `selected.gguf`.
- Final workflow: `scripts/finish-training-v3.cjs` waits for selection, evaluates base/old/new on reserved cases once, and starts an isolated preview on port **3003** with the selected command adapter and base TWILL. Existing previews are preserved. Do not claim this preview is ready until the workflow has completed and its live report has passed.

Current development baselines use the same prompts, grammar, decoding seed and Metal settings: base 121/303 default-equivalent commands; previous adapter 262/303. These are broader fixtures than the v2 validation set, so do not compare their percentages as if the test set were unchanged.

## Verification so far

67 JavaScript tests and five Python tests pass, covering routing, identity, reserved/family/context isolation, contrast coverage, batching remainders, masked dummy batches, tokenization and adapter conversion. The [saved data verification](game-training-v3-verification.json) passed all 2,405 rows across splits (1,573 train / 303 validation / 375 test / 54 old reserved / 100 new reserved).

No new TWILL behavior adapter, generated puzzle campaign, phone service or deployment is claimed. Final checkpoint measurements, reserved results and live evidence will be appended when the running experiment finishes.
