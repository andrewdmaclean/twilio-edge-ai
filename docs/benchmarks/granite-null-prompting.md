# Granite Nano command review — 2026-10-29

Keep Granite-4.0-350M as the model and keep the existing command defaults. The two new prompt variants are
experiments, not a production fix. No fine-tuning or Twilio deployment was performed.

## Model identity

Granite-4.0-350M **is a Granite Nano model**, specifically the dense instruct variant. IBM's
[Nano repository](https://github.com/ibm-granite/granite-4.0-nano-language-models) lists dense and hybrid models
in the 350M and 1B families, with both base and instruct checkpoints. The
[350M model card](https://huggingface.co/ibm-granite/granite-4.0-350m) specifies Apache-2.0 and native tool calling.
The handoff records that H-350M was tested and dropped; these experiments do not re-evaluate H-350M.

## Review findings

- Variant B's tools say to ask for missing values, but round-two labels and grammar use calls with `null` arguments.
  Its numeric tool schemas also specify game ranges although the extraction task should copy out-of-range input.
- The old example selector groups only by tool name. Its ten Machine examples contain **zero incomplete
  placements**, despite the intended missing-value behavior.
- Splits were deduplicated before input normalization. Some inputs become identical after normalization:

  | Task | Validation inputs also in training | Test inputs also in training |
  | --- | ---: | ---: |
  | Tanks commands | 11/80 | 9/74 |
  | Machine commands | 5/85 | 16/91 |

  This is overlap with the full training pool, not necessarily with the selected ten examples. No model was
  trained on this pool. It still weakens claims that these are independent, held-out inputs.
- The evaluator's default context is **2048**, whereas the Twilio experiment used **1024**. Variant B's Machine
  prompt averages **1039 tokens before generating an answer**. It cannot fit that Twilio context unchanged.
  Reducing context to 512 also requires shortening the prompt first.
- Existing command scoring treats any clarification as equivalent to another clarification. This can conceal
  a wrong tool or discarded known arguments. The evaluator now also reports exact extraction before validation.

## Matched Machine validation results

All runs use the same 85 validation records, official Q4_K_M weights, macOS llama.cpp b11976, CPU-only,
one thread, `--jinja`, context 2048, prompt caching, greedy generation, GBNF and ten fixed training examples.

| Variant | Correct game outcome | Exact extraction | Outcome excluding train overlap | Mean prompt tokens |
| --- | ---: | ---: | ---: | ---: |
| B, unchanged cue descriptions | 58/85 | 58/85 | 56/80 | 1039 |
| E, nullable extraction schemas and complete/incomplete example buckets | 47/85 | 46/85 | 45/80 | 1119 |
| F, E plus buckets for each relation and each missing-slot pattern | 64/85 | 62/85 | 60/80 | 1166 |

E's two incomplete examples both omitted the part and used `above`. Many outputs then copied that pattern.
F covers all four relations and separately covers missing part, missing location, and all arguments missing.
This helps removal commands (6/7, versus B's 0/7), but incomplete placements remain poor: F gets the exact
arguments right in only **1/10**, and chat/waiting outcomes fall from B's **8/8** to **5/8**.
This is exploratory validation tuning; F was not subsequently scored on the test split.

Before the matched validation runs, an unchanged B test run scored **55/91**, broadly reproducing the handoff's
Machine regression (previously 53/91). That initial run predates prediction reporting and has no saved raw
report. Do not treat small score differences as established improvements.

Mean generated output is roughly 28–30 tokens across these validation runs. Applying the handoff's measured
Twilio generation rate of 7–8 tokens/s suggests **3.5–4.3 seconds for generation alone**, before uncached prompt
work. This is an estimate, not a new Twilio measurement. The earlier 1.6–2.6 second warm observations used
shorter replies and do not establish command latency for these prompts.

Raw reports include the examples, expected answers, every prediction, timings and server flags:
[B](granite-cues-validation.json), [E](granite-null-validation.json), [F](granite-slots-validation.json).

## Rejected experiment: reference input words

We tested having the model choose the action and point to argument words in the normalized message:

```text
Input:  0:put 1:the 2:fan 3:below 4:the 5:ramp
Output: place 2 below 5
```

Code resolves those word positions to `fan` and `ramp`, builds `place(fan, below, ramp)`, and validates it. Missing
arguments remain `null`. Tokenization and copying are mechanical; the model still chooses intent, relation and
argument roles. No keyword routing is needed. Unknown or invalid references must fail validation.

Both variants were tested on all 80 Tanks and 85 Machine validation messages with the same model, runtime
flags and ten-example selection used above. Machine's examples, inputs and expected answers match F exactly.
G constrained references to existing word indexes; H additionally constrained references to words of the
correct argument type (part, number or direction). All tools remained available; neither variant routed intent
in code.

| Variant | Tanks outcome / exact extraction | Machine outcome / exact extraction |
| --- | ---: | ---: |
| G, word references | 17/80 / 17/80 | 18/85 / 18/85 |
| H, typed word references | 43/80 / 29/80 | 33/85 / 29/85 |
| F, native JSON, previous Machine comparator | Not measured | 64/85 / 62/85 |

The compact output averaged 5.3 tokens for Tanks and 6.7–6.8 for Machine, versus F's 29.2 for Machine.
Machine's prompt shrank from 1166 to about 526 tokens. G nevertheless produced invalid argument references
on 60/80 Tanks and 59/85 Machine messages. H eliminated these type errors but did not fix tool choice or
argument selection. Some apparent H successes are generic clarifications from the wrong tool; exact
extraction exposes that difference.

**Decision: reject this implementation and restore the prior native JSON evaluator.** At the user's request,
the G/H prototype modules, tests and evaluator hooks were removed. Existing native prompt variants remain.
The raw reports are preserved as historical evidence, not as runnable variants:
[G](granite-word-references-validation.json), [H](granite-typed-references-validation.json).

## Reproduce

Set `LLAMA_SERVER` to the local b11976 executable. Then run:

```sh
node scripts/eval-granite-games.cjs \
  --variant f-slot-examples --shots 10 --constrain \
  --tasks machine-commands --split validation \
  --report docs/benchmarks/granite-slots-validation.json
```

Substitute `b-cues` or `e-null` for the other runs and use distinct report paths. `--context` now sets the
server context explicitly; `--port` permits choosing an unused loopback port. Local HTTP access requires
permission outside the sandbox in this workspace.
