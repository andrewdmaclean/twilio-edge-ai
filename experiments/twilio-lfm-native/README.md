# LFM2.5-350M inside Twilio Functions — native llama.cpp

Verified on 2026-10-28, Node 24, Andrew profile. The model performed inference inside the Function's container using the native llama.cpp harness previously tested with Falcon.

## Measured result

| Measure | On Twilio |
| --- | --- |
| Model | Official LFM2.5-350M Q4_K_M, 229,312,224 bytes |
| Runtime | Native llama.cpp b11976 `llama-server`, one CPU thread |
| First loading invocation | 6.60 s; 3/12 chunks verified |
| Second loading invocation | 6.62 s; 9/12 chunks verified |
| Third loading invocation | 5.18 s; remaining chunks fetched in 2.26 s; server started in 2.91 s |
| First warm reply (16 tokens) | 4.243 s; prompt 2.400 s; generation 8.3 tok/s |
| Second warm reply (13 tokens) | 3.751 s; prompt 2.327 s; generation 8.4 tok/s |
| Third warm reply (21 tokens, cap 32) | 4.904 s; prompt 2.502 s; generation 8.4 tok/s |
| Node + server RSS sampled after calls | 486–487 MiB |

These are individual observations, not latency percentiles or a load test. The reported RSS sums the two processes after each call; it does not measure the cgroup peak or all file-cache charges. Headroom against a presumed 512 MiB allowance is small. The model is runnable in this configuration, but that does not establish production memory safety or room for Needle in the same process/container.

Cold setup required **three invocations**, totaling about 18.4 s of Function execution (20.4 s including HTTP overhead). This is not a single sub-10-second cold start. Verified chunks and the server are cached in `/tmp`/process state. Cache reuse depends on requests reaching the same warm container; Twilio routing does not guarantee that, and this test does not solve general cold-start orchestration.

Replies were fluent enough to complete a runtime smoke test but did not reliably describe the actual shot correction. For example, after a shot fell short the model said it would aim for the next target. No tank move accuracy, complete puzzle validity, or simulator solvability was established here. The next model-quality work should use the actual game tasks and validation, rather than treating successful inference as successful gameplay.

Raw observations, including the earlier aborted one-call startup attempt, are in `../../docs/benchmarks/twilio-lfm350-native.jsonl`.

## Where everything runs

- Inference happens in native `llama-server` inside the Twilio Function container, listening only on `127.0.0.1`.
- The compressed native runtime is bundled as private assets in the main Service (about 13.3 MB compressed).
- Model chunks are public assets across six Twilio helper Services (two chunks of at most 20 MB per helper). The model license is included with those assets.
- On cold setup, the Function streams those **Twilio asset URLs** into a single preallocated `/tmp/model.gguf` file. Three workers write separate offsets and check each chunk's SHA256. Successful chunks are recorded atomically so another loading invocation can resume.
- There are **no Hugging Face requests, external model hosting calls, or external inference requests from the Function**. Hugging Face was used locally to obtain the official GGUF before uploading it to Twilio.
- The Function is public with a random `PROBE_KEY` guard, supplied in the POST body. The key is not included in URLs or committed files.

## Current isolated resources

The main test Service is `ZS451542c98490318e4c97c74971c9ca01`, environment `probe`. It was reused from the shelved node-llama-cpp probe; the currently deployed handler is the native llama.cpp handler. Its domain is `twilio-nlc-lfm-2601d6-3837-probe.twil.io`, path `/llm`.

Six model asset Services were created for this test:

| Name | SID |
| --- | --- |
| twilio-lfm-2601d6-w1 | ZS6c190451ed7ee0000c7b3b256f6280b0 |
| twilio-lfm-2601d6-w2 | ZS0deba866ab355c9ff076a2f1420c78f8 |
| twilio-lfm-2601d6-w3 | ZS7646f17a9c47a603b0ab201224321357 |
| twilio-lfm-2601d6-w4 | ZS8375fda496bfdc2e0e0b6abb61434d3e |
| twilio-lfm-2601d6-w5 | ZS10f86fcb10fe5c6788957e881befbe1a |
| twilio-lfm-2601d6-w6 | ZSfdbcf6cbfdef9bff002f71049151d7a1 |

The test deployment is retained for follow-up work. No phone-number configuration or pre-existing Service was changed. The key and generated manifests are in the staging directory `/private/tmp/twilio-lfm-native-probe`, not in the repository. Recreate the key if that temporary directory is lost.

## Source and reproduction

- `llm.js`: the key-protected probe, native startup, resumable Twilio-only model fetch, timings and RSS.
- `prepare.py`: stages local runtime/model assets. This experiment script contains this session's exact test Service SID and uses its existing `.env`; review those values before reusing it for another deployment. It does not deploy anything by itself.
- `deploy-test.py`: deploys the staged helpers and then the exact main test Service. Records each created helper SID before moving on. Reuses already-recorded helpers on retry.
- `measure.py`: sends startup and chat requests, records JSONL results, and never logs the key.
- `../../scripts/build-llamacpp-bundle.sh`: reproduces the pinned native runtime bundle in `hf/llamacpp-bundle`.

Model source: `LiquidAI/LFM2.5-350M-GGUF`, revision `657e078c94084481950a2d555a941481f715536b`, file `LFM2.5-350M-Q4_K_M.gguf`. Verified local SHA256: `7e6f72643caafc9a68256686638c4d7916f2cec76d1df478d4c3ddcd95a6aed4`.

The existing Falcon experiment remains in `../twilio-llamacpp`. Cactus and node-llama-cpp experiments are preserved separately; neither is the runtime used for the result above.
