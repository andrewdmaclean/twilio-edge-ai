# LLM inside a Twilio Function: llamafile + helper Services

Verified on 2026-10-28 (Andrew profile, node24). All test Services were deleted afterwards.

## Result

Falcon-H1-Tiny-90M-Instruct (Q4_K_M GGUF, 58.6 MB) ran inside a Twilio Function on llamafile 0.10.6-thin.

| Measure | Value |
| --- | --- |
| Cold start | 6.8 s: 5.4 s to download 103 MB into /tmp, 1.4 s to start the llamafile server |
| Warm reply, 1 thread, ~60-token prompt + 16 tokens | ~2.7 s (prompt ~1.6 s, generation ~1.1 s at ~14 tok/s) |
| Warm reply, 2 threads, 32 tokens | ~5 s (~10 tok/s): slower, the Function gets well under one sustained vCPU |
| Peak memory (Node + llamafile) | 236-280 MB of the 512 MB limit |

Local Mac comparison (1 thread): ~180 tok/s and 172 MB peak. Twilio is roughly 13x slower for sustained generation.

## Why this shape

- A build has roughly 50 MB of room (dependencies + assets), so weights and the 44 MB llamafile binary live
  as **public assets in three helper Services** (~30-34 MB each, chunks of 17 MB; public assets allow 25 MB per file).
- onnxruntime-web is not an option: it needs ~500 MB RSS to load SmolLM2-135M (4-bit weights unpacked in WASM).
  llamafile keeps them 4-bit.
- On a cold start `llm.js` streams every chunk straight to a file in /tmp (on disk, not RAM), then starts
  llamafile as a background server that survives warm invocations.

## Twilio-specific gotchas

1. `spawn('sh')` fails with ENOENT; use `/bin/sh` (PATH lacks it).
2. llamafile's APE bootstrap needs `gzip`, which the Function environment lacks. It skips that step when
   `$TMPDIR/.ape-1.10` exists, so `llm.js` unpacks the loader itself with zlib from the binary
   (Linux x86_64 branch: offset 42217024, 4180 bytes, for 0.10.6-thin) and sets `TMPDIR=/tmp`.
3. A Function killed for memory returns HTTP 200 with an empty body and no logs.
4. node24 needs `@twilio/runtime-handler` 2.1.2 (not yet on public npm).
5. Async handlers should return a `Twilio.Response` rather than calling `callback`.

## Files

- `llm.js`: the main Function (`?key=...&phase=load|chat&say=...&tokens=...`).
- `manifest.example.json`: chunk URLs in order, thread count and the APE loader location. Deployed as the
  private asset `/manifest.json`.

## Next optimizations

- Prompt reading dominates: keep the system prompt fixed and enable llamafile prompt caching so only new tokens
  are processed; a fine-tuned model can use much shorter prompts.
- Keep containers warm with a ping, since a cold start costs ~7 s.
