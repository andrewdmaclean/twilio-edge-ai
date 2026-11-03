# Twilio bench: decision and tool models inside a real Function

One temporary Service (`twilio-llm-bench`, node24, 512 MB) ran the shared runtime with the demo's settings. It was deployed
on 2026-11-03 and deleted right after (`teardown.sh`). The Mac results it checks are in `../decision-bench` and
`../tool-bench`.

```
bash research/twilio-bench/deploy.sh        # one Service; prints the /bench URL
node research/twilio-bench/run.cjs <URL>    # warm each model, time every message
bash research/twilio-bench/teardown.sh      # delete it by exact SID
```

`run.cjs` sends several messages per call. That is only safe when each message takes well under 3 s. For slower models,
send one message per call: `from` = the task's last message.

## The Function's CPU

- Intel Xeon @ 2.50 GHz, 2 cores shown, **AVX2 only** (no AVX-512, no AMX).
- **It gets 0.29 of one core.** CPU time over wall time in a 2 s busy loop was 0.29 twice. That is why 2 threads were
  slower than 1, and why Mac-to-Twilio factors measured with Granite don't carry over to other models.

## Laya English Q4_0 (decision model, 252 MB)

- **Warm-up:** 16 s (3 downloads of about 5 s each, a 2 s join, a 2.7 s start).
- **Memory:** llama-server uses 389–406 MB, leaving about 240 MB free.
- **Answers:** same as on the Mac.
- **Time per message (one message per call):**

  | Request | Time |
  |---|---|
  | 1 question (33–52 tokens) | 5.5–5.8 s |
  | 2 questions (65–98 tokens) | 7.2–7.5 s |
  | 4 questions | over 8 s (timed out) |

- **The Mac-based estimate was ~3.5x too optimistic.** Time barely grows with tokens, so most of it is a fixed cost
  per request on this CPU.
- **Requests that time out keep the server busy.** The next requests then queue behind them, and Twilio started a
  second Function copy, which warmed up from scratch.

## Qwen3 0.6B Q4_0 (tool routing, 382 MB)

Settings: 2 slots of 1024 tokens, prompt cache in 8-bit (`-fa on -ctk q8_0 -ctv q8_0`).

- **Warm-up:** about 50 s. The 4 downloads took about 5 s each; the start and one prompt chunk took longer than one call.
- **Memory:** llama-server uses 434–439 MB, leaving **55–67 MB free**.
- **Time:** one short tool message ("ok cool", with the system prompt and examples already cached) took **over 9 s,
  4 times out of 4**. That was guided JSON through llama-server's `json_schema`.

**Verdict: neither fits the demo.**
- Laya only fits setups with one question.
- Qwen3 0.6B is too slow and has almost no memory to spare.

## Run 2: Julia-1 and Laya multilingual (Q8_0), one message per call

Deployed and deleted on 2026-11-03. Options had one-line descriptions ("described" style). The raw log is in
`results-julia-lmul.json`. The run stopped at Laya multilingual's 4-question PII task, which timed out.

| | Julia-1 (144M, 168 MB) | Laya multilingual (322M, 357 MB) |
|---|---|---|
| Warm-up | ~19 s | ~28 s |
| llama-server memory / free | 286 MB / 337 MB | 404–410 MB / 344 MB |
| 1 question (36–72 tokens) | **0.5–1.0 s** | **2.0–2.6 s** |
| 2 questions (91–142 tokens) | 1.3–2.0 s | 3.6–5.1 s |
| 4 questions (~121 tokens) | 1.5–3.0 s | over 8 s (timed out) |
| Triage: team | 8/12 | **10/12** |
| Triage: urgency | 7/12 | 8/12 |
| Appointment reply | 4/12 | **8/12** |
| Tool routing | 7/10 | 7/10 |
| Lunch vote: option / against | 5/12, 9/12 | 4/12, 9/12 |
| PII flags | 13/40 | — |
| Language | 2/8 | — |

Unlike Laya English, time grows with the number of tokens here, with no large fixed cost per request. Laya
multilingual reads about 29 tokens/s, Julia-1 about 70.

## Run 3: why Laya English was slow (repacking? no)

Deployed and deleted on 2026-11-03 (`why.cjs`, raw log `results-why.json`). One question per request. The same files
were run three ways:
- **default:** llama.cpp repacks 4-bit weights on Intel AVX2;
- **`--no-repack`;**
- **`--load-mode none`:** repacked, without memory-mapping the file.

| | Server memory (own copy / mapped file) | Free | 55 tokens | 78 tokens | ~155 tokens |
|---|---|---|---|---|---|
| Laya default | 406 MB (219 / 186) | 255 MB | 4.3 s | 5.8 s | over 9 s |
| Laya `--no-repack` | 275 MB (21 / 254) | 447 MB | 5.5 s | 7.4 s | over 9 s |
| Laya `--load-mode none` | 278 MB (263 / 16) | 217 MB | 4.3 s | 5.8 s | over 9 s |
| Granite default | 440 MB (209 / 231) | 267 MB | prompt 27.2 tok/s | generation 7.4 tok/s | |
| Granite `--no-repack` | 331 MB (93 / 239) | 382 MB | prompt 23.9 tok/s | generation 7.0 tok/s | |
| Granite `--load-mode none` | 332 MB (316 / 16) | 158 MB | prompt 27.4 tok/s | generation 7.3 tok/s | |

**What this shows:**
- **There was no memory thrashing:** 0 disk page faults and 0 MB read per request, in every setting. Repacking does
  keep a second copy (~200 MB), but the mapped file pages are clean and reclaimable, so free memory stays at ~255 MB.
- **Repacking makes requests faster:** turning it off cost Laya ~25% and Granite's prompt reading ~12%. Keep the default.
- **Laya English is just a big model:** it reads ~15 tokens/s (about 65 ms per token plus ~0.7 s per request), against
  ~29 for Laya multilingual. It has 3x the compute per token (30 layers at width 1024, against 24 at 768).
- **Run 1's short messages were 1.5–2 s slower than this.** Run 4 points to the cause: copies run at different speeds.

## Run 4: parallel Function copies (`fanout.cjs`)

Deployed and deleted on 2026-11-03. Laya English Q4_0, a 55-token one-question probe. "At once" means N calls in
flight together, so Twilio runs each call on its own copy, with its own 0.29 of a core.

| | One after another | All at once |
|---|---|---|
| 4 questions (3 rounds) | 24.1–26.3 s | **6.5–6.7 s** |
| 8 questions (3 rounds) | 37.7–51.9 s | **6.5–6.7 s** |

- **Parallel copies work:** 8 questions take about as long as the slowest single one.
- **Copies differ in speed.** The same request takes 1.9–6.3 s depending on the copy, and most copies sit near
  4.1 s or 6.3 s. A parallel decision waits for its slowest copy. This variation, rather than run 1 being disturbed,
  probably explains why run 1 (~5.8 s) was slower than run 3 (~4.3 s).
- **Warm-up:** 4 copies took 44 s from cold, warmed in waves of concurrent calls. One copy was replaced partway through.
