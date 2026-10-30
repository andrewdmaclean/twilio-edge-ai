# One Twilio Service: Granite-4.0-350M + Needle, measured on Twilio

Verified 2026-10-29 (Andrew profile, node24, llama.cpp b11976). The test Service was deleted afterwards.

## The size limit, explained

Twilio Functions run on AWS Lambda, whose direct-upload deployment package is capped at **50 MB zipped**.
Dependencies and **private** assets go inside that package; **public and protected assets do not** (Twilio serves
them from its CDN). A single build with 36.9 MB of private assets and **250 MB of protected assets** (28 files,
largest 17.8 MB, under the 25 MB per-file limit) deployed successfully.

Protected assets return HTTP 403 to unsigned requests. The Function fetches them with an `X-Twilio-Signature`
computed from `context.AUTH_TOKEN` (`twilio.getExpectedTwilioSignature(authToken, url, {})`).

## Granite-4.0-350M (IBM, Apache-2.0, official Q4_K_M GGUF, 237 MB), 1 thread

| Step | Measured |
| --- | --- |
| Cold download of 250 MB into /tmp | 10.6 s, so split across 2 calls (each stops after ~7 s) |
| llama-server start | 4.0 s (its own call) |
| Prompt processing | ~29-30 tok/s (Mac-based estimate was 32) |
| Generation | ~7-8 tok/s (estimate was 8.4) |
| Peak memory, Node + llama-server | **489-498 MB of 512**: almost no headroom |

| Prompt | No cache | Same prompt, cached | New notebook lines, cached prefix |
| --- | --- | --- | --- |
| Opponent turn (116 prompt tok, ~10 out) | 5.2 s | 1.8 s | 2.6 s (27 tok processed) |
| Taunt reply (86 prompt tok, ~13 out) | 4.5 s | 1.6 s | 2.2 s (13 tok processed) |
| Puzzle design (102 prompt tok, up to 160 out) | timed out at 9 s | 6.3 s for 48 tok | timed out |

Untrained quality: no valid shot line, a refusal ("I'm sorry, but I can't assist with that.") to a taunt, and
JSON with the wrong structure for the puzzle. Fine-tuning is required.

## Needle 3 on Twilio x86_64 (libneedle 3.3.3 via koffi, weights as 35 MB of private assets)

| Step | Measured |
| --- | --- |
| Read weights | 1.3 s, 152 MB RSS |
| Bind library + load weights | 25 ms + ~320 ms, 194 MB |
| `needle_init`, no tools | 2.0 s |
| `needle_init`, 1 tool with no parameters | 2.9 s |
| `needle_init`, 4 tanks tools (ranges, enums) | **> 9.5 s: killed by the 10 s limit** |

Tool-grammar compilation is CPU-heavy and Twilio's share of a CPU is small; on a Mac load + init takes ~0.35 s.

## Takeaways

- Model weights belong in protected assets; one Service per game is enough.
- Prompt caching cuts a live turn to ~1.6-2.6 s; puzzle generation must be chunked across calls or run ahead.
- Memory is the tightest limit: trim context (`-c 512`), consider the official Q3_K_M (208 MB), and keep Node lean.
- Needle needs simpler schemas or a different setup to initialize within 10 s on Twilio.
