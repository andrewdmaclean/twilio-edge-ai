# Local game quality comparison: Falcon, Smol and LFM

Run on 2026-10-28 (Vancouver; raw UTC timestamps are 2026-10-29).

LFM2.5-350M Q4 was the strongest of these small samples for concise, relevant dialogue and direct arithmetic. It was not a reliable game decision-maker. The tested IQ3_M and IQ2_M exports lost important behavior; their smaller files did not preserve Q4 quality.

## Four-model Q4 comparison

Each model answered 14 prompts with two fixed sampling seeds, giving 28 replies. Ten prompts have objective checks; four need qualitative review. These are repeated prompts, not 28 independent tasks or a representative accuracy benchmark.

| Model, all Q4_K_M | Exact shot adjustments /12 | Exact command copy /4 | Part instruction following /4 | All objective checks /20 |
| --- | ---: | ---: | ---: | ---: |
| Falcon-H1-Tiny-90M | 0 | 2 | 4 | 6 |
| SmolLM2-135M | 0 | 2 | 4 | 6 |
| SmolLM2-360M | 0 | 4 | 4 | 8 |
| LFM2.5-350M | 0 | 4 | 4 | 8 |

The shot tasks require increasing/decreasing power by exactly 5, keeping the angle, or capping power at 100. Each was run with and without a JSON grammar. All four models usually copied the previous power instead of changing it. Grammar produced well-formed JSON but did not correct the decision.

The copy task supplies the exact angle and power. Falcon and Smol-135 passed only with grammar; Smol-360 and LFM passed with and without it. The part tasks explicitly tell the model which part to select and constrain the JSON schema; these are simple instruction-following checks, not independent evidence of physics reasoning. The scorer checks the chosen part and a nonempty hint, not the hint's meaning.

Qualitative review of the four unscored prompts:

- **Falcon:** dialogue wandered into tails, cheeks and unrelated narration. The original tank prompt produced confused labels and numbers; puzzles invented physical behavior or changed the goal.
- **Smol-135:** repeated itself, wrote code instead of requested JSON, and hit the token cap in 14/28 replies. Its puzzle outputs expanded repeated field names instead of finishing a useful puzzle.
- **Smol-360:** more fluent than Smol-135, but missed the requested correction in dialogue, omitted the requested shot numbers and wrote puzzle prose instead of JSON.
- **LFM Q4:** the clearest instruction following in short dialogue, although bland. For example, it said `Increasing power on my next shot!` and `Decreasing power on my next shot.` It still returned placeholders instead of numbers on the original tank prompt. Puzzle outputs included code fences, omitted useful placement details or gave incoherent hints. No puzzle's solvability was established.

These observations are an assistant review of the saved outputs, not an independent blinded evaluation.

## LFM quantization comparison

The same 14 prompts and settings were then run on the two smaller exports.

| LFM artifact | Actual model file | Reduction from Q4 | Objective checks /20 | Bare-number arithmetic controls /4 |
| --- | ---: | ---: | ---: | ---: |
| Official Q4_K_M | 229,312,224 bytes | — | 8 | 4 |
| Community i1-IQ3_M | 183,658,912 bytes | 19.9% | 6 | 0 |
| Community i1-IQ2_M | 142,879,136 bytes | 37.7% | 6 | 0 |

The objective aggregate hides a substantial difference in open-ended quality. All three can copy explicitly supplied fields with grammar, so that easy task masks degraded arithmetic and language.

Exact examples, seed 42:

| Prompt | Q4_K_M | IQ3_M | IQ2_M |
| --- | --- | --- | --- |
| `What is 60 + 5? Reply with only the number.` | `65` | `60` | `13` |
| `What is 70 - 5? Reply with only the number.` | `65` | `45` | `70 - 5 = 65` |

At seed 123, IQ2 answered `10` for the addition. Its subtraction contains the right arithmetic but fails the requested bare-number format; this is not counted as an arithmetic-value error.

IQ3's short-shot response contained the correct `{angle:45,power:65}` values in both seeded runs, but surrounded the JSON with `forfor` and code fences. The strict interface check failed, while manual recovery finds correct values in 2/12 adjustment replies. The other models/artifacts recovered 0/12. This illustrates why format and meaning must be reviewed separately.

IQ3's dialogue also lost precision: `Missed! But don't worry, I'm ready for the next power-up!` does not clearly say to increase shot power. IQ2 drifted further, with phrases such as `P: Mentioning increasing power on your next shot.` and an unrelated claim that the player reached the next level.

For the original puzzle prompt, IQ2 returned:

````text
```solution
goin
goin
```
````

The other seeded IQ2 puzzle output listed only `goal`, `parts`, `hint` inside a solution fence. Neither was a puzzle.

**Recommendation:** retain Q4 as the quality baseline. These particular IQ3 and IQ2 files are not convincing replacements for the game tasks. If size must fall, investigate a less aggressive artifact such as IQ4_XS or an official quantization-aware-distilled Q4 build, then run the same checks; neither was tested here. Do not infer that every 2-bit/3-bit model or converter behaves like these exports.

The official Q4 and community IQ files come from different publishers. This compares usable artifacts rather than isolating bit width with one controlled conversion pipeline. Their embedded chat-template hashes match, and the follow-up checks resolve all LFM variants to the same ChatML wrapper. That rules out an obvious template difference; it does not prove every conversion detail is equivalent.

## Follow-up controls

After the initial failure to adjust shots, four additional prompts were run with both seeds on every artifact: direct addition, direct subtraction, a few-shot adjustment, and copying a shot already calculated by game code.

- LFM Q4 answered all four bare-number arithmetic trials correctly. Other models sometimes wrote correct equations with extra text, so strict format failures must not be described as universal inability to add.
- Every artifact failed both few-shot long-shot adjustments under the strict check. Several copied a number from an example instead of applying the rule.
- Every artifact passed both code-calculated shot copies with grammar.

This supports a narrow next design: game code computes and validates the move; a small model handles tightly specified text. It does not yet demonstrate that any model can independently aim or design a solvable machine.

## Runtime and settings

- One fresh Node process per model and per suite; no concurrent inference.
- Local macOS ARM64, Node v24.22.2, installed `node-llama-cpp` 3.22.2 with llama.cpp v0.7.0.
- The installed binary includes Metal and initializes that backend; all runs request and report `gpuLayers: 0`, with one CPU evaluation thread. These are local model-quality comparisons, not Twilio runtime/latency measurements. The Twilio harness uses a different pinned llama.cpp release.
- Context 1,024, batch size 64, one sequence, flash attention disabled, mmap enabled.
- Same system prompt (`Follow the user instructions carefully.`), temperature 0.2, top-k 20, top-p 0.9, seeds 42 and 123; model-specific chat templates resolve automatically. Sequence history is cleared between prompts.
- Identical per-prompt token caps across models: 96 for shot/part tasks, 64 for dialogue, 256 for the original puzzle; 32 for simple arithmetic controls. A 60-second per-reply timeout guards the local run. No completed suite recorded a runtime error.
- JSON tests use strict `JSON.parse` on the complete answer. Code fences or extra prose fail the interface check. Schema-assisted and plain prompts are recorded separately. No puzzle simulator or solver was run.

All prompts, schemas, settings, model sizes, local SHA256 hashes, responses and stop reasons are retained in the JSONL files. The main suite initially failed in the sandbox while initializing Metal; that failed run is not included in the results. The completed runs used the same local runtime outside the sandbox.

## Sources and reproduction

Models:

- [Falcon Q4_K_M](https://huggingface.co/tiiuae/Falcon-H1-Tiny-90M-Instruct-GGUF): existing local file; hash in the load record.
- [Smol-135 Q4_K_M](https://huggingface.co/bartowski/SmolLM2-135M-Instruct-GGUF): existing local file; hash in the load record.
- [Smol-360 Q4_K_M](https://huggingface.co/bartowski/SmolLM2-360M-Instruct-GGUF): downloaded at revision `7be6f65`; hash in the load record.
- [Official LFM Q4_K_M](https://huggingface.co/LiquidAI/LFM2.5-350M-GGUF): existing local file used in the Twilio native experiment; hash in the load record.
- [Community LFM IQ files](https://huggingface.co/mradermacher/LFM2.5-350M-i1-GGUF/tree/3d5f8ef): downloaded at revision `3d5f8ef`; hashes in their load records.

Runner: `../../scripts/bench-game-quality.mjs`. Requires the existing `experiments/twilio-node-llama-cpp` dependencies and downloaded GGUF files. Choose a fresh output directory for each run; existing result files are never overwritten.

```sh
node scripts/bench-game-quality.mjs docs/benchmarks/game-quality-q4-local
node scripts/bench-game-quality.mjs --sanity docs/benchmarks/game-quality-q4-sanity
node scripts/bench-game-quality.mjs --models=lfm350-iq3,lfm350-iq2 docs/benchmarks/game-quality-lfm-iq
node scripts/bench-game-quality.mjs --sanity --models=lfm350-iq3,lfm350-iq2 docs/benchmarks/game-quality-lfm-iq-sanity
```

Raw output directories beside this report:

- `game-quality-q4-local/`: four-model main comparison, 112 replies.
- `game-quality-q4-sanity/`: four-model controls, 32 replies.
- `game-quality-lfm-iq/`: IQ3/IQ2 main comparison, 56 replies.
- `game-quality-lfm-iq-sanity/`: IQ3/IQ2 controls, 16 replies.

Total: 216 replies. These local checks created no Twilio resources and changed no deployed Functions.
