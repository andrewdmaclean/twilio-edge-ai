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

## Model files

Everything goes in `hf/models/` (git-ignored). The Mac llama.cpp build, `llama-server` and `llama-quantize` (b11976),
comes from `bash scripts/fetch-llama-macos.sh`.

**The demo's models** are pinned in `services/llm/lib/models.cjs`. Fetch one with
`node services/llm/model.cjs fetch <id>`, which checks its checksum:
- `granite-4.0-350m`
- `qwen2.5-0.5b`
- `smollm2-135m`, `smollm2-360m`
- `laya-multilingual`, `julia-1`

**Research-only files:**
- **Download:** `curl -fL -o hf/models/<file> https://huggingface.co/<repo>/resolve/<revision>/<file>`.
- **Check:** `shasum -a 256 hf/models/<file>`.

- **`Julia-1-BF16.gguf`**: Julia-1 at full precision, to compare with the 8-bit file (decision-bench).
  - From `ggml-org/Julia-1-GGUF` @ `1e6b48a6983d7467f8eedc2cb0d21267b5fc052d`
  - SHA-256 `229d167b78fe6362b55a6a1bcaf204cf838bb2b7b872a2fe90686dad7c5d626e`
- **`Laya-Q8_0.gguf`**: Laya English, 8-bit (decision-bench).
  - From `ggml-org/Laya-GGUF` @ `845f314dd047fc2444a5289a4d50c1e1d59e27e1`
  - SHA-256 `c06528c5746d3bb8baa72a27938be95abbfd0b226f8471e8a9e365ed0bb066d2`
- **`Laya-BF16.gguf`**: Laya English at full precision, the source of the 4-bit file below.
  - From `ggml-org/Laya-GGUF` @ `845f314dd047fc2444a5289a4d50c1e1d59e27e1`
  - SHA-256 `edeea94939cd1575c1f984c28982170c0e47caab66e4b80993fed992519573b4`
- **`Laya-Q4_0.gguf`**: Laya English, 4-bit (decision-bench, twilio-bench runs 1, 3 and 4). Made here, not downloaded:
  `hf/llama-macos/llama-quantize hf/models/Laya-BF16.gguf hf/models/Laya-Q4_0.gguf Q4_0`. Ours came out as
  SHA-256 `dba560f64f7178acb5896f28007343de420b01a025a281f14222646b4b16d9b4`.
- **`Qwen3-0.6B-Q4_0.gguf`**: tool-bench, and twilio-bench run 1.
  - From `unsloth/Qwen3-0.6B-GGUF` @ `50968a4468ef4233ed78cd7c3de230dd1d61a56b`
  - SHA-256 `33bcc57074ec7b6eada5a90651ee546ec0c2b271002c22baf9f1b2dd1e8f75cb`
- **`Decision-2.0-Kai-0.6B-Q4_K_M.gguf`**: tried, but doesn't load in llama.cpp b11976 (it needs a fork).
  - From `vllm-sr/Decision-2.0-Kai-0.6B-GGUF` @ `633669dbe862e28d6b11c24bf097ea47ac4bd841`
  - SHA-256 `0404cbd066555c96e9a8a9cff818b1645fe6d8868a933cd3938b2b4dea453d58`

**Not here:** the earlier game demos (Tiny Tanks, The Incredible Machine) and their LoRA fine-tuning were retired
on 2026-11-02, before this repo's history starts.
