# Research: how we got here

The benchmarks, Twilio test Services and findings behind the choices in the code (`services/`, `runtime/`,
`scripts/`). Research uses the code, but the code never loads anything from here; it only points here for the why.
Model files live in `hf/` (git-ignored). Each script says how to run it at the top.

## Findings

- [`twilio-runtime.md`](twilio-runtime.md): what a Function offers and what we measured there:
  - CPU (0.29 of one core), memory, `/tmp` and size limits;
  - which runtimes work;
  - Granite's speed;
  - llama.cpp's 4-bit repacking;
  - running work on parallel Function copies (fan-out).
- [`model-selection.md`](model-selection.md): the text and decision models tried, measured and ruled out, and why.

## Studies

| Folder | Question it answered | Where |
|---|---|---|
| [`system-prompt-bench/`](system-prompt-bench) | What does base Granite 350M do with only a system prompt? 9 tasks, each as prompt only, enforced JSON, and one example per answer. | Mac |
| [`decision-bench/`](decision-bench) | Do decision models (Julia-1, Laya multilingual, Laya English) beat Granite on the choice and yes/no answers of those tasks? `ensemble.cjs` tries combining models. | Mac, 1 CPU thread |
| [`tool-bench/`](tool-bench) | Native tool calling (each model's own tool format) for Granite, Qwen2.5 0.5B and Qwen3 0.6B on the tool-routing messages. | Mac, 1 CPU thread |
| [`twilio-bench/`](twilio-bench/README.md) | The same models inside a real Function, through a temporary Service that is deleted after each run. Run 1: Laya English and Qwen3. Run 2: Julia-1 and Laya multilingual. Run 3: does repacking slow Laya English (no). Run 4: parallel Function copies. | Twilio |
| [`swarm-render/`](swarm-render/README.md) | **Plan, not started:** text a scene and ~28 Function copies path-trace it at once, one tile each. Its first step, a parallelism probe, is partly answered by twilio-bench run 4. | Twilio |

**Not here any more:** the earlier game demos (Tiny Tanks, The Incredible Machine) and their LoRA fine-tuning were
retired on 2026-11-02. Git history keeps them.
