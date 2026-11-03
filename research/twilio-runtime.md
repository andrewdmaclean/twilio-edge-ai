# Running a language model inside a Twilio Function

This is what was measured while making `runtime/twilio/` work (2026-10-28 to 10-29, node24). The throwaway
experiments behind these numbers were removed once their findings were built into the runtime.

## The Function environment

**What a Function runs on:**
- x86_64 Amazon Linux 2023, glibc 2.34, Node 24, 2 vCPU (Intel Xeon 2.5 GHz), **AVX2 only** (no AVX-512, no AMX).
- **A Function gets 0.29 of one core.** CPU time over wall time in a 2 s busy loop was 0.28–0.29, measured four times
  (2026-11-03). That is why 2 threads run slower than 1.
- One CPU thread is about 2.4× slower than an M-series Mac. Don't scale Mac timings by one factor, though: a decision
  model came out ~2–3× slower than the factor measured with Granite predicted.
- **Copies differ in speed.** The same request took 1.9–6.3 s depending on the copy.
- Memory: 512 MB (`AWS_LAMBDA_FUNCTION_MEMORY_SIZE`). `/proc/meminfo` shows ~658 MB total.
- If a process is killed for memory, the Function returns HTTP 200 with an **empty body and no logs**.

**Files:**
- `/tmp` is ext4 with about 538 MB free, and you can run programs from it.
- `/tmp` and running child processes survive warm invocations. A new Function copy starts empty.
- `/lib64` has libstdc++, libgcc_s, libssl 3 and libcrypto 3, but **no libgomp.so.1**.

**Packages:**
- `@twilio/runtime-handler` must be 2.1.2 for node24. Twilio's registry has it; public npm stops at 2.1.0.

## Sizes and assets

**Upload limit:**
- Functions run on AWS Lambda, whose upload is capped at **50 MB zipped**.
- Dependencies and **private** assets count toward it. **Public and protected assets don't**, because Twilio serves those from its CDN.
- A failed build gives an empty error.

**Per-file limits:** private assets 10 MB per file; public and protected 25 MB per file.

**What that means for the model:**
- The model ships as **protected** 20 MB pieces. One build with 250 MB of protected assets deployed fine.
- Protected assets return 403 without a signature. The Function fetches them with an `X-Twilio-Signature` computed from `context.AUTH_TOKEN` (`runtime/twilio/loader.cjs`).
- Only private assets can be read straight from disk (`Runtime.getAssets()[path].path`). That's why the small manifest is a private asset.

## Runtime choice

| Runtime | Result |
|---|---|
| onnxruntime-web | Out. It needs ~500 MB just to load SmolLM2-135M (it unpacks 4-bit weights). |
| onnxruntime-node | Out. Its dependency made the build fail. |
| node-llama-cpp | Out. npm pulls CUDA and Vulkan builds (~700 MB). |
| llamafile 0.10.6 | Worked. Warm 16-token reply 2.7 s. |
| **llama.cpp `llama-server` b11976** | **Used.** Warm 16-token reply 1.7 s (~24 tok/s on a 90M model); the runtime is 13 MB gzipped. |

How llama.cpp gets into the Function:
- `scripts/build-llamacpp-bundle.sh` takes the official `ubuntu-x64` release and keeps only `llama-server`, its libraries and six Intel CPU variants. ggml picks the best variant at runtime.
- It adds `libgomp.so.1` from a manylinux2014 wheel (GCC runtime library exception).
- It gzips each file.
- The Function unpacks them into `/tmp/llama` with zlib and starts the server with `LD_LIBRARY_PATH=/tmp/llama`.

## Granite 4.0 350M (Q4_K_M, 237 MB) on one thread

| Step | Measured |
|---|---|
| Download 250 MB into `/tmp` | ~10.6 s, so it's split across 2 calls |
| Start llama-server | 3.5–5.4 s (its own call) |
| Prompt processing | ~30 tokens/s |
| Generation | ~6–8 tokens/s |
| Memory, llama-server + Node | ~305 MB + ~80 MB. Downloads run in a child process; context per slot is trimmed; batch is 64. |
| Same prompt, cached | 1.6–1.8 s instead of 4.5–5.2 s |

**What follows from these numbers:**
- **Every step must fit in one call (under 10 s).** The engine loads in resumable steps:
  - download the model in parts of at most 100 MB (about 6 s each);
  - join the parts;
  - start the server;
  - read the prompt in chunks of 100–300 tokens (per model).

  "Start" is done only once the server answers. A bigger model (Qwen2.5 0.5B) takes about 9 s to load, so its start spans two calls. Any failed step is retried on the next call.
- **Memory once loaded** (MemAvailable, out of ~658 MB): Granite 245 MB, SmolLM2 135M 388 MB, SmolLM2 360M 330 MB, Qwen2.5 0.5B ~200 MB.
- **Prompt caching is essential.** Only the new message is read on each turn.
- **Free generation is the slow part.** Guided decoding (`scripts/guided-decode.cjs`) has code write the forced text, so a JSON reply costs one model pass per real choice. Text replies are capped at about 40 tokens.
- **Timed-out requests keep the server busy.** That's why every turn has a time budget below 10 s.

## Repacking 4-bit weights (measured 2026-11-03)

On Intel AVX2, llama.cpp b11976 repacks Q4_0, Q4_K, IQ4_NL and MXFP4 weights into a faster layout. It does not repack
Q8_0 or Q6_K there (`ggml/src/ggml-cpu/repack.cpp`).
- **The repacked copy costs ~200 MB** next to the memory-mapped file. The mapped pages are clean and reclaimable, so
  this showed 0 disk page faults per request on Twilio: it does not thrash.
- **Keep the default.** `--no-repack` saves that memory but was ~25% slower for Laya English and ~12% slower at reading
  prompts for Granite (27.2 → 23.9 tokens/s). `--load-mode none` (repacked, no mapped file) has the same speed but
  less free memory.

Details: `research/twilio-bench/README.md`, run 3.

## Parallel Function copies (fan-out)

Twilio runs requests that arrive at the same time on **separate copies** of a Function. Each copy has its own
0.29 of a core, its own memory and its own `/tmp`. So work that splits into independent pieces can run side by side:
one Function (the coordinator) sends each piece to another Function of the same Service at the same moment, then
combines the answers.

Measured with a decision model, one question per request (2026-11-03, `research/twilio-bench/fanout.cjs`):

| Questions | One after another | All at once |
|---|---|---|
| 4 | 24–26 s | 6.5–6.7 s |
| 8 | 38–52 s | 6.5–6.7 s |

**What it takes:**
- **One endpoint, many copies.** You deploy one Function; Twilio decides how many copies run. Each answer returns on
  its own request, so answers never mix, even with several callers at once.
- **Warm copies.** Each copy loads its own model (~16–30 s). Warm several by keeping that many requests in flight at
  once; 4 copies warmed from cold in 44 s. Copies are recycled after about 10 idle minutes.
- **The slowest copy sets the time.** Copies differ in speed, so the whole job waits for the slowest piece.
- **Capacity:** at most 30 Function copies run at once per account, and each message costs 1 + N Function runs.
- **Plan for cold and slow pieces.** A request that lands on a copy still loading gets a warm-up answer, and the
  coordinator has to handle it (retry, or answer with what is ready).

Not used in the demo yet. Decide setups are kept to 2–4 questions per message instead (`services/llm/README.md`).

