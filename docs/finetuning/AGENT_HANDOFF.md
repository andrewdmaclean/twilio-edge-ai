# Agent handoff: align LoRA training with the playable games

**Active follow-up:** the opponent is now named **TWILL**. Balanced v3 command training is running for three epochs, with validation-only checkpoint selection and a separate base model for TWILL. See [v3 status, paths and results](MLX_V3_RESULTS.md) before continuing. Preserve the running training and evaluation jobs and all earlier artifacts.

**Implementation update, 2026-10-29:** the aligned command LoRA has now been trained with MLX, converted, loaded in an isolated managed preview, and measured against the base. See [MLX v2 results and remaining work](MLX_V2_RESULTS.md) before continuing. That report records the dataset, code paths, results, live checks and limitations, including Pip dialogue regressions and the first full run's unseeded NumPy shuffle. The assignment and original source snapshot below are preserved as history; statements such as “not implemented yet” describe that earlier snapshot.

Prepared 2026-10-29. Start here, then read [the live display contract](../game-display.md) and [the source/data audit](handoff-audit.json). The audit records hashes so you can detect edits made after this snapshot. Re-run `node scripts/audit-game-training.cjs` before relying on counts.

## Assignment

Update data generation, preparation, training, evaluation, and adapter loading to match the current runtime. Keep the existing Granite base model/weights as the baseline. This is a training-contract migration, not a model replacement. Implement and verify the changes; do not stop at recommending them. Keep the working UI, real model inference, and local mock Sync intact.

Use versioned new datasets and output directories. Preserve existing data, holdouts, benchmark results, adapters, and model files for comparison. The repository currently reports most files as untracked; these are real workspace contents, not disposable scratch files. Do not clean/reset the workspace. Do not assume this handoff or generated audit represents changes committed to Git.

## What already works

- `npm run ui` serves http://localhost:3001. `?room=demo` selects a shared local room.
- Only Sync is mocked: in-memory Documents/Streams over SSE. The model is real Granite-4.0-350M Q4_K_M under the installed local llamafile runtime.
- Tiny Tanks has animated movement/shots, collision and damage, terrain craters, win handling, model-generated Pip replies, and model-chosen firing **or movement**.
- Pip sees visible positions/distance/height, wind, health, incoming shot results, last shot and six recent actions. There is no best-shot search. Grammar excludes an exact previously failed angle/power at unchanged positions and wind; it never supplies winning shots. Keep that transparent safeguard.
- The machine has an authored ball-to-bucket puzzle, deterministic physics, simulated success/failure, board inventory, placing/removing/repositioning parts, and directional `adjust` commands. The parser receives current board context.
- The managed preview currently does **not** load a LoRA. An external `LLAMA_URL` server may have its own adapter; the preview cannot infer that.
- Live smoke evidence: Pip moved left 30, fired 45/75 and missed, then fired 45/65 and hit. Machine commands placed the fan, nudged it left, moved it down two cells, repositioned it relative to the bucket, and removed it through real model calls.

Puzzle layouts are **not** model-generated in the running preview. Old puzzle JSON examples are not proof of solvability. Real SMS/voice and Twilio Sync integration are also not implemented.

## Source of truth and exact contracts

| Area | Current files | Contract |
| --- | --- | --- |
| Tool definitions and validation | `games/shared/tools.js`, `games/shared/commands.js` | Validate names, enum values and integer types/ranges, including optional arguments. |
| Player command inputs | `scripts/command-prompt.cjs` | Runtime prompt includes tool schemas; machine prompts also include demonstrations and authoritative goal/fixed/placed/bin/last-run context. |
| Command outputs | `scripts/preview-model.cjs`, `games/shared/grammars.js` | `<tool_call>\n{"name": ..., "arguments": ...}\n</tool_call>`. `ask_player` and `not_a_command` are tool calls. |
| Tank tools | `games/shared/tools.js` | `fire(angle:0..90,power:0..100)`, `move(direction:left/right,distance:0..100)`, `new_match`, ask/none. |
| Machine tools | `games/shared/tools.js` | `place(part,relation,anchor)`, `adjust(part,direction:left/right/up/down,distance?:1..6)`, `remove(part)`, `run`, ask/none. |
| Machine defaults | `scripts/preview-game.cjs` | Missing/null `adjust.distance` defaults to one grid cell. Missing part/direction must not be invented. `place` may reposition an existing movable part without consuming inventory. Fixed parts cannot move. |
| Pip input/output | `scripts/opponent-prompt.cjs` | JSON `{name:"fire"|"move",arguments:{...},reply:string}`; no `<tool_call>` wrapper. Move distance 10..100. Reply 4..80 characters, pre-action intent, no invented hit/win claims. |
| Match simulation and turns | `games/tanks/match.js`, `scripts/play-turn.cjs` | Code owns collisions, observed results, damage and outcomes. Model chooses action; no fabricated fallback action on inference failure. |
| Machine simulation | `games/machine/physics.js` | 60 Hz, current goal is first ball entering bucket from above. Match display coordinates: x right, y down. |
| Training | `scripts/train-granite-mlx.py`, `scripts/prepare-granite-commands.cjs` | Current MLX path is command-only and must be migrated before training current contracts. |
| Conversion | `scripts/convert-mlx-granite-lora.py`, `scripts/convert-granite-lora.sh` | MLX converter accepts attention q/v LoRA tensors only. Do not change target modules without updating and testing conversion. |

The runtime command and opponent outputs are deliberately different jobs. Do not flatten them into one legacy shot string format.

## Confirmed mismatches

1. Original `data/granite-games/train.jsonl`: 4,367 rows at audit time, **zero machine `adjust` targets**, 1,434 opponent targets in old `Thought/Shot` format, and 463 structure-only puzzle targets.
2. Prepared `hf/granite-commands-mlx/data/train.jsonl`: 2,535 rows, **zero `adjust` targets**, and no opponent/puzzle jobs.
3. Legacy LFM data has seven `adjust` examples, but uses `adjust(part,change)` and other old tools/directions. It is not compatible with the current typed Granite contract.
4. `experiments/prompt-variants/i-commands-lora.js` still lists only machine place/remove/run. It is used by data preparation and differs from the live prompt.
5. `prepare-granite-commands.cjs` reads `messages[1]` as the only user input and `messages[2]` as the target. This would discard board context or read a demonstration as the answer for current multi-message prompts.
6. `train-granite-mlx.py` hard-codes 256 tokens in both `tokenize_rows` and `TrainingArgs(max_seq_length=256)`. The current machine prompts exceed that budget. It correctly refuses truncation; preserve that behavior.
7. The old opponent teacher/evaluator uses `games/tanks/physics.js::shoot`, which measures crossing target height. Actual match play uses muzzle position, terrain/tank collisions and craters in `match.js`. The old benchmark should remain a historical benchmark, not label the new match task.
8. `puzzleExample()` places random parts without solving the layout and includes goal types that the current goal checker does not support. Do not train/promote these as valid gameplay puzzles.
9. The managed preview has no `--lora` argument, so a newly trained adapter will not affect it until loading is implemented.

## Work order and acceptance gates

### 1. Align command data and prompt serialization

- Establish one versioned prompt contract shared by dataset generation, evaluation and runtime. Reuse `buildCommandPrompt` or deliberately introduce a compact shared prompt; do not train short schema-free prompts and evaluate on different long prompts without measuring that mismatch.
- Preserve all input messages and select the **final target assistant completion**, not a hard-coded message index. In-context assistant demonstrations must be masked from loss. Keep the exact tokenizer chat-prefix check and assistant-only loss.
- Add machine adjustment/default/distance/missing-direction examples; relative repositioning; fixed/placed/available distinctions; occupied/out-of-board rejection; inventory after removal; rerun after editing; negation/chat. Include different board states for the same utterance.
- Keep parser extraction and game validation separate. For example, parsing a request to move a fixed ball can produce a correctly extracted call while code rejects the game action. Do not mix rejection narration into a tool-only target.
- Record canonical gold behavior for omitted `adjust.distance` (runtime accepts null/omitted or explicit default 1). Keep exact raw tool-call metrics separate from default-equivalent game-action metrics.
- Extend normalization/dedup keys to include task, final player input and relevant board/history context. The old text-only key would conflate identical utterances on different boards. Split by scenario family/layout/trajectory **before** expanding paraphrases or turns. Preserve existing holdouts and leakage checks.
- The command strings embedded as runtime demonstrations and the live smoke scripts are already seen examples. Do not label them unseen generalization tests. Reserve additional paraphrases and scenarios before generating training data.

Acceptance: every current tool has positive/negative/missing-slot examples; no split leakage; every final target parses under the same contract used in inference; current game checks pass.

### 2. Token audit and command LoRA trial

- Tokenize the full prompt plus final completion using the actual local Granite tokenizer and chat template. Report p50/p95/max and counts over proposed limits for each task.
- Add one `--max-length` option used consistently by tokenization checks, `TrainingArgs`, logs and saved manifests. Choose it from measured lengths, not from this document. Do not silently truncate board/history or assistant targets.
- Keep the existing rank/learning-rate baseline for the first aligned-data comparison. Current MLX defaults are rank 16, q/v attention LoRA, LR 2e-4. This handoff does not establish that another rank or target-module set is better.
- Run a short trial into a **new** output directory; record base identity/hash, source/data hashes, splits, prompt version, sequence length, target modules, seed, token counts, metrics, memory and elapsed time. Keep conversion compatibility covered by tests.

Acceptance: token lengths fit intentionally, finite losses, correct assistant-only mask, reproducible metadata and no overwriting existing adapters.

### 3. Pip behavior and dialogue data/evaluation

- Supervise the current fire-or-move JSON contract using the actual observation builder and real match results, with multi-turn trajectories covering miss correction, incoming hits, repositioning, firing after moving, boundaries, low health, and successful-shot reuse.
- Label *observed* results using `match.js`; do not feed future shot scores, winning candidates or the selected teacher shot as input. Code may verify offline targets, but runtime must retain independent model choices.
- Include brief grounded replies appropriate to the selected action. Review examples against actual health/outcome; avoid confident invented hits, wins or impossible wind effects. JSON validity alone does not establish reply truthfulness.
- Evaluate legal actions, movement availability, repeated failed shots, sensible correction direction when applicable, completed turns and reply grounding. Multiple actions can be reasonable, so do not score opponent quality solely by exact equality to one teacher action or perfect hit rate.

Acceptance: held-out trajectory evaluation shows both movement and firing are supported, no unvalidated actions execute, and errors restore the player's turn without fake opponent moves.

### 4. Verified puzzle-generation data, then runtime integration

- Scope the first generation task to the supported ball-to-bucket goal. Build complete working layouts, run `simulate`, remove selected movable parts to create puzzles, and retain a concrete solution witness.
- A witness must be executable using actual tool placement/adjustment rules, available inventory and locked fixed parts—not just an arbitrary list of coordinates the player cannot construct.
- Verify the initial board does not already satisfy the goal and the completed witness does. Reject malformed, trivial or unsolved candidates. Split by underlying layout/solution family, not by paraphrased goal text alone.
- Runtime/UI currently infer fixed part count from the authored preview's first three parts. Before loading variable generated layouts, introduce explicit fixed/movable metadata or stable identifiers across state validation, action execution, inventory UI and model context. Update those consumers together.
- Train only on verified puzzle targets. Preserve `fixed`/`bin` and goal constraints through shared schema/validation. Add a new-puzzle phone/model command only when the goal, witness validation and lifecycle are wired through mock Sync; do not advertise endless generated puzzles based only on JSON generation.

Acceptance: each accepted puzzle has a reproducible executable solution witness and simulator-confirmed outcome; current authored puzzle still works; unsupported goals never silently pass.

### 5. Adapter loading and end-to-end comparison

- Add explicit opt-in managed adapter configuration (e.g. `PREVIEW_LORA`, **not implemented yet**) in `preview-model.cjs`. Validate the file and pass `--lora` only when configured. Never imply the base-only server has an adapter loaded.
- Surface actual base/adapter identity in preview metadata and evaluation reports. For externally managed `LLAMA_URL`, require explicit reported metadata or label adapter identity unknown.
- Parameterize conversion output paths for new adapters; `convert-granite-lora.sh` currently writes one fixed output file. Validate converted output against the existing base before promotion.
- Run base-only versus adapter under identical runtime prompts, grammar, decoding settings, fixtures and seeds. Report grammar-assisted validity separately from semantic accuracy and gameplay outcomes.
- Keep the base-only path working and retain a rollback path. No deployment or publishing is part of this local training handoff.

Acceptance: the reported adapter is actually loaded; matched local reports show whether it improves command/behavior quality; unit and real-model game checks pass.

## Commands that work now

```sh
# Read-only source/data coverage snapshot (does not tokenize or train).
node scripts/audit-game-training.cjs

# Deterministic tests; no model loading required.
npm test

# Live preview. Keep running in its own terminal.
npm run ui

# Run sequentially against the preview; it accepts one inference at a time.
node scripts/check-machine-controls.cjs
node scripts/check-opponent-behavior.cjs
node scripts/check-preview-sync.cjs
```

The live checks load the actual installed model and can take time. Behavior samples are smoke evidence, not guaranteed performance across seeds. Browser visual review was unavailable in the authoring session; review desktop/mobile rendering with a browser when available.

The following are existing legacy entry points, **not** a ready recipe for the migrated dataset:

```sh
node scripts/prepare-granite-commands.cjs
.venv/bin/python scripts/train-granite-mlx.py --help
.venv/bin/python scripts/convert-mlx-granite-lora.py --help
```

`scripts/eval-granite-games.cjs` does not implement a conventional help-only exit; read its argument parsing before invoking it. Its command/native variants and old opponent/puzzle scoring need alignment with the new contracts. Do not start a long training run merely because an old command still executes.

## Report back

Deliver versioned datasets/manifests, shared prompt code, updated preparation/training/evaluation/conversion/loading paths, tests, measured token lengths, base-vs-adapter results, and a precise list of anything still unsupported. Distinguish implemented code, executed tests, a trained adapter, a loaded adapter and a deployed service. Do not claim one from evidence of another.
