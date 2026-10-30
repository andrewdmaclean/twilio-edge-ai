> Historical experiments. The current choice is **Granite-4.0-350M (Granite Nano, instruct)**.
> LFM2.5 was subsequently excluded by the project's license requirement. See [HANDOFF.md](HANDOFF.md).
> The aligned Granite command LoRA has now been trained with MLX and tested locally. See [measured results and remaining limitations](finetuning/MLX_V2_RESULTS.md). The default preview remains base-only.

## Game tool-call bake-off (2026-10-28)

A matched 20-prompt local comparison scored LFM2.5-350M Q4_K_M at 16/20 exact tool calls and Needle 3 at 11/20. LFM led on Tiny Tanks (9/10 vs 8/10) and Incredible Machine (7/10 vs 3/10); Needle was much faster (about 0.1–0.25 s vs 3.6–5.8 s per LFM request on the Mac). This is one smoke-test pass, not a general ranking. LFM’s long tool prompts make Twilio’s 10-second limit a material unknown. Full cases and failure details: [comparison report](benchmarks/game-toolcalls-comparison.md) and [raw records](benchmarks/game-toolcalls-lfm-needle.jsonl).

## Same-Function test update (2026-10-28)

The isolated `seq` environment tests Needle in a short-lived child followed by native
llama.cpp/LFM2.5-350M in the same invocation. **Not yet working:** Linux Needle weight
loading finishes in about 0.5 s, but native tool initialization exceeds the 6.5 s worker
guard. Single-CPU affinity and compact schemas did not resolve it. No combined-model
success is established; LFM-only success remains separate. See
[the experiment](../experiments/twilio-sequential/README.md) and raw
[measurements](benchmarks/twilio-sequential.jsonl).

# Model selection — 2026-10-28

LFM2.5-350M Q4_K_M has now run inside a Twilio Function using native llama.cpp b11976: observed warm replies took 3.75–4.90 s, with 486–487 MiB combined Node/server RSS after calls. Cold setup took three resumable loading invocations. This is the selected runtime/model direction for further game evaluation, not proof of reliable game decisions or production memory safety. See [the deployed experiment](../experiments/twilio-lfm-native/README.md) for exact limits and results. The older raccoon implementation still defaults to SmolLM2-135M. Cactus and node-llama-cpp were explored separately and are not the runtime used in this Twilio test.

## Candidates considered

| Candidate | Decision |
| --- | --- |
| SmolLM2-135M Q4 with quantized embeddings | Existing baseline; short thoughts still often vague. |
| SmolLM2-360M | Benchmark existing Q4 build. Q8 adds weight memory and is not a repetition cure. Earlier Q4 results already exceeded the assumed budget with Needle. |
| Liquid LFM2.5-230M | Downloaded official Q4 ONNX; implemented hybrid cache runner. Faster locally, but generic/repeated thoughts. Publisher explicitly does not recommend creative writing. |
| Liquid LFM2.5-350M | ONNX was heavy; official Q4_K_M GGUF under llamafile later measured 292 MB runtime peak and 1.19 s median. Best next tuning candidate, with semantic drift still unresolved. |
| Qwen3-0.6B | Tested community ONNX Q4, thinking disabled. Stock export is 919 MB with FP32 vocabulary weights; 4.76 s median and 2,417 MB process peak. Not a fit in this export. GGUF Q4 would be a different test. |
| Gemma 3 270M IT | Consider for task-specific tuning, but the large embedding table needs attention (170M of 270M parameters). Not benchmarked. |
| BlenderBot-400M-Distill | Not selected: encoder-decoder architecture requires a separate runner; open-domain dialogue training does not establish instruction-following for this game. A 400 MB figure assumes quantization, not the standard full precision weights. It has no persistent memory unless the application supplies history. |

Sources: [Liquid 230M](https://huggingface.co/LiquidAI/LFM2.5-230M), [Liquid 350M](https://huggingface.co/LiquidAI/LFM2.5-350M), [Qwen](https://huggingface.co/Qwen/Qwen3-0.6B), [Gemma](https://developers.googleblog.com/en/introducing-gemma-3-270m/), [BlenderBot](https://huggingface.co/facebook/blenderbot-400M-distill).

## Reproduce

Run separately so each model gets its own process and memory measurements:

```sh
npm test
npm run bench:needle
node scripts/bench-thoughts.cjs
node scripts/bench-thoughts.cjs hf/smol-360M
bash scripts/download-liquid.sh 230M
bash scripts/download-liquid.sh 350M
node scripts/bench-thoughts.cjs hf/lfm-230M
node scripts/bench-thoughts.cjs hf/lfm-350M
npm run play -- -i
```

The thought benchmark uses identical facts, greedy decoding, a 24-token limit and a cooperative 6-second generation deadline. Native inference calls can overrun the deadline; this is not a hard timeout. It logs cold model loading separately, per-turn RSS and process peak RSS (Node reports maxRSS in KiB). Results are local Mac CPU measurements, not Twilio estimates. No Needle model is loaded in the thought benchmark. The automatic `accepted` flag is only a text heuristic, not a semantic or humour rating. Inspect the raw outputs.

## Remaining issues

Removing regex triggers substantially reduced Needle accuracy. The new 24-command fixture checks arguments as well as tool names, negation, and unrelated messages. The benchmark deliberately exits nonzero on misses. Do not hide these failures behind synonym routing. Further model/schema work is required before the demo is reliable.

Both narration runners now explicitly release per-step tensors and disable CPU arena/memory-pattern caching to reduce retained buffers. Facts always appear unchanged, with an optional generated thought underneath. The word/object filter cannot prove a thought is factually consistent.

No fine-tuning, model promotion, SMS/voice deployment or real Twilio memory measurement has occurred. `/probe` is ready for an isolated protected deployment; it does not load a model or stress-test the memory ceiling.

## Latest local results

Identical one-example prompt, 8 facts, models run in separate processes. Peak includes loading and generation; memory values below are decimal MB converted from maxRSS.

| Model | Median generation | Peak process memory |
| --- | ---: | ---: |
| SmolLM2-135M | 1.18 s | 474 MB |
| SmolLM2-360M | 3.34 s | 813 MB |
| LFM2.5-230M | 1.27 s | 533 MB |
| LFM2.5-350M | 2.60 s | 532 MB |

None of these figures include Needle. Raw outputs are in `docs/benchmarks/`. The Liquid 350M export supports last-token-only logits, whereas the 230M export emits logits for the full prompt, so parameter count alone does not predict memory. These small samples do not establish a general model ranking. The older raccoon-adventure routing fixture passed 14/24 exact actions without regex triggers; that result is separate from the current two-game, 20-prompt LFM-vs-Needle comparison above.

## Requested GGUF trials with llamafile

Used **llamafile 0.10.6-thin** at the user's request. No standalone llama.cpp installation was made. RWKV was excluded at the user's request.

Each model ran on CPU with one generation thread, one prompt thread, a 512-token context, a 128-token batch, a single server slot, thinking disabled, and no prompt caching. Same eight facts, system instruction, one example, greedy decoding and 24 generated tokens as the ONNX trial. Model-specific chat templates come from the GGUF/server. Unlike the ONNX runner, this test does not implement a no-repeat-ngram constraint or stop at the first newline; it allows up to 30 seconds per HTTP request to measure completion. The timings include full prompt processing and loopback HTTP overhead. These results do not establish a general model ranking.

| Model / actual artifact | File | Median reply | Sampled runtime peak | Result on the game task |
| --- | ---: | ---: | ---: | --- |
| TinyLlama-1.1B-Chat-v1.0 Q2_K | 483 MB | 5.96 s | 542 MB | Character drift: claimed to be a sandwich and a professional chef. |
| H2O Danube3-500M Chat Q6_K | 422 MB | 2.54 s | 492 MB | Often gave generic writing advice; many replies hit the 24-token cap. |
| Qwen3.5-0.8B Q4_K_M | 533 MB | 2.71 s | 726 MB | More on-topic, but still changed facts/character motivation and invented a prize. |
| Gemma 4 E2B | Not downloaded | — | — | Checked available artifacts: Q2_K_XL is 2.404 GB; even UD-IQ2_M is 2.291 GB. Exact Q1_S/plain Q2_K was not found in the checked repository. Available builds exceed the stated Twilio asset budget before loading. |

Memory here is **summed process-tree RSS sampled every 100 ms**, including llamafile and any worker, excluding the Node benchmark driver and Needle. Brief peaks can be missed. ONNX rows use the Node process's high-water RSS, so the measurement methods differ. Memory values use decimal MB. A ~512 MB Twilio allowance remains an assumption, not a measured limit. None of these trials ran inside Twilio.

The TinyLlama source checkpoint is [TinyLlama/TinyLlama-1.1B-Chat-v1.0](https://huggingface.co/TinyLlama/TinyLlama-1.1B-Chat-v1.0); its tested Q2_K conversion is from TheBloke. Danube is the official H2O Chat conversion. Qwen3.5 and Gemma artifacts are from Unsloth. Exact repository revisions, file sizes and published hashes are recorded in `benchmarks/candidate-sources.json`.

Qwen3.5 generated empty `<think>` blocks despite disabled thinking. Raw responses are preserved as `rawText`; displayed `text` strips only an empty leading block. The 24-token cap includes those markers. The automatic acceptance flag is a weak filter: it accepted several obviously incorrect responses, so it must not be presented as accuracy.

Recommendation after the first GGUF group: retain SmolLM2-135M as the working baseline. The second GGUF group below supersedes the earlier memory conclusion for Liquid 350M. No production default has been changed. Danube Q6 alone plus llamafile is already near the assumed memory ceiling, before the application and Needle. With the current 9 MB asset chunks, Danube Q6 + llamafile-thin + Needle weights need at least 56 assets, before the Needle library; that exceeds the stated 50-asset budget.

Reproduce the GGUF trials (run separately):

```sh
python3 scripts/fetch-llamafile.py
python3 scripts/fetch-candidates.py tinyllama tinyllama-1.1b-chat-v1.0.Q2_K.gguf
python3 scripts/fetch-candidates.py danube h2o-danube3-500m-chat-Q6_K.gguf
python3 scripts/fetch-candidates.py qwen35 Qwen3.5-0.8B-Q4_K_M.gguf
node scripts/bench-llamafile.cjs hf/tinyllama/tinyllama-1.1b-chat-v1.0.Q2_K.gguf tinyllama-q2
node scripts/bench-llamafile.cjs hf/danube/h2o-danube3-500m-chat-Q6_K.gguf danube-q6
node scripts/bench-llamafile.cjs hf/qwen35/Qwen3.5-0.8B-Q4_K_M.gguf qwen35-q4
```

The candidate downloader records a repository revision, verifies published file sizes and LFS hashes on new downloads, and checks for free disk space plus a 128 MiB reserve. Initial parallel downloads exhausted available disk; those incomplete files were removed and downloads were retried with the thinner runtime and disk checks. Model downloads are gitignored under `hf/`. After disk again became tight, the user approved removal of the TinyLlama, Danube and Qwen3.5 GGUF weights to free 1.44 GB; their results and pinned manifests were retained.

## Second GGUF group: DistilQwen, Granite and Liquid

All three requested candidates were tested with llamafile 0.10.6-thin and the original eight-scene prompt, on one CPU thread with the same settings as the first GGUF group.

| Model | Actual quantization | File size | Median reply | Sampled runtime peak |
| --- | --- | ---: | ---: | ---: |
| DistilQwen2.5-0.5B-Instruct | Local Q4_0 conversion | 284 MB | 1.40 s | 367 MB |
| Granite-4.0-H-350M | Official Q4_K_M | 223 MB | 1.32 s | 378 MB |
| LFM2.5-350M | Official Q4_K_M | 229 MB | 1.19 s | 292 MB |

These peaks exclude Node and Needle. The GGUF result materially changes Liquid's feasibility compared with its ONNX export. It does not establish that its replies are accurate: Liquid invented a squirrel and lunch money, Granite prematurely claimed to be eating the sandwich, and DistilQwen called itself a mouse. All three also produced some relevant responses. The automatic acceptance flag passed these failures and is not an accuracy measure.

A second prompt experiment removed the example and reduced the instruction to: “You are a hungry raccoon sneaking around an office. Reply with one short, funny thought in first person about what just happened.” It reduced prefill time but did not resolve event or character drift. The original prompt and production functions remain unchanged.

| Simpler-prompt experiment | Median reply | Runtime peak | Additional observation |
| --- | ---: | ---: | --- |
| Granite Q4_K_M | 0.93 s | 493 MB | Changed the sandwich into a cheeseburger. Peak RSS varied substantially from the original-prompt run. |
| DistilQwen Q4_0 | 1.21 s | 369 MB | Still spoke to the player instead of consistently being the raccoon. |
| Liquid Q4_K_M with Needle loaded in Node | 0.95 s narration | 292 MB | **508 MB sampled peak for Node + Needle + llamafile together.** Routing time is logged separately. |

The combined measurement sums RSS for the Node driver and the llamafile process tree every 100 ms. It can miss brief peaks and can count shared pages more than once. The driver exercises the native Needle engine using representative commands, then asks Liquid to react to fixed fixture facts; this is not a full SMS/voice integration test. The ~512 MB Twilio allowance is still unverified. 508 MB locally gives little confidence in deployment headroom without measuring the actual environment.

### DistilQwen conversion and validation

No unmodified ready-made GGUF was found in the searched repositories; the available community search results were modified `heretic` variants and were excluded. `scripts/convert-distilqwen.py` streams the original Alibaba checkpoint from a recorded revision and writes GGUF directly, avoiding a full-precision file on disk and avoiding PyTorch. It uses gguf 0.19.0's Qwen2 tensor name mapping and Q4_0 quantizer. All eligible matrix weights, including embeddings, become Q4_0; biases and normalization weights stay FP32. This differs from mixed Q4_K_M and may affect quality.

The converter checks architecture, all tensor name mappings and offsets, source byte count and the published source SHA256 when available. It converted all 290 tensors. The resulting model loaded successfully in llamafile. Before the eight-scene trial, the GGUF tokenizer's IDs were checked against the original Hugging Face tokenizer for ordinary text, chat control tokens and multilingual/emoji input. `tokenizerVerified: true` is recorded in the result. Conversion details and the exact source revision are in `benchmarks/candidate-sources.json`.

### Recommendation

Use **LFM2.5-350M Q4_K_M under llamafile as the next tuning candidate**, rather than rejecting it on ONNX memory results. It is the lightest and fastest of this group and has much better local headroom when run alone. Keep facts authoritative and train or otherwise improve the short thought task before promoting it. Keeping Needle and narration in separate Twilio Functions may reduce per-invocation memory, but this has not been implemented or measured. No model can yet be called ready for Twilio deployment from these tests.

Reproduce the new trials (each benchmark is a separate process):

```sh
python3 scripts/fetch-candidates.py granite350 granite-4.0-h-350m-Q4_K_M.gguf
python3 scripts/fetch-candidates.py liquid350-gguf LFM2.5-350M-Q4_K_M.gguf
.venv/bin/pip install gguf==0.19.0 requests
.venv/bin/python scripts/convert-distilqwen.py
node scripts/bench-llamafile.cjs hf/granite350/granite-4.0-h-350m-Q4_K_M.gguf granite350-q4
node scripts/bench-llamafile.cjs hf/liquid350-gguf/LFM2.5-350M-Q4_K_M.gguf liquid350-q4
node scripts/bench-llamafile.cjs hf/distilqwen/DistilQwen2.5-0.5B-Instruct-Q4_0.gguf distilqwen-q4 --verify-tokenizer-dir hf/distilqwen
```

Append `--simple` for the simpler-prompt experiment, and `--with-needle` to include the native Needle engine and the Node process in the application memory measurement. Use distinct output labels to preserve earlier results. Raw outputs for both prompt variants are in `benchmarks/`.
