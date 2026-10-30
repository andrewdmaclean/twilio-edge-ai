# LLM inside a Twilio Function: native llama.cpp + helper Services

Verified on 2026-10-28 (Andrew profile, node24). All test Services were deleted afterwards.
This supersedes `../twilio-llamafile` as the recommended runtime.

## Result

Same model (Falcon-H1-Tiny-90M-Instruct Q4_K_M GGUF, 58.6 MB), same prompt (~70 tokens), 16-token reply, 1 thread.

| Measure | llamafile 0.10.6-thin | **llama.cpp b11976 (`llama-server`)** |
| --- | --- | --- |
| Warm reply | 2.7 s | **1.7 s** |
| Prompt processing | 1.6 s | **1.05 s** |
| Generation | ~14 tok/s | **~24 tok/s** |
| Cold start | 6.8 s | 7.3 s (5.7 s download + unpack, 1.5 s start) |
| Peak memory (Node + server) | ~256 MB | ~311 MB |
| Runtime download | 44 MB | 13.3 MB gzipped + 66 KB libgomp |

## How it works

- `scripts/build-llamacpp-bundle.sh` takes the official `llama-bXXXX-bin-ubuntu-x64` release, keeps only
  `llama-server`, its libraries and six Intel CPU variants (ggml picks the best at runtime), and gzips each file.
  Every file references at most GLIBC_2.34, matching Twilio's Amazon Linux 2023.
- The environment has libstdc++, libgcc_s, libssl.so.3 and libcrypto.so.3 in /lib64 but **no libgomp.so.1**;
  the script adds one from a manylinux2014 wheel (glibc 2.17; GCC runtime library exception).
- Bundle files and model chunks are public assets in two helper Services (~35 MB each).
- On a cold start `llm.js` downloads in parallel, gunzips the bundle into /tmp/llama with zlib, streams the
  model to /tmp/model.gguf, and launches `llama-server` with `LD_LIBRARY_PATH=/tmp/llama`. The server survives
  warm invocations; the Function talks to it over 127.0.0.1.

## Files

- `llm.js`: the main Function (`?key=...&phase=load|chat&say=...&tokens=...`).
- `manifest.example.json`: bundle file names/URLs, model chunk URLs and thread count, deployed as the
  private asset `/manifest.json`.

## Next optimizations

- Prompt caching for the fixed system prompt (prompt processing is still ~60% of a reply).
- Grammar-constrained output for game moves.
- Keep containers warm; a cold start is ~7 s.
