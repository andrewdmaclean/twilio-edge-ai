# Model selection

## Twilio Edge AI model lineup (2026-11-02)

These models are for [services/llm](../services/llm/README.md). The aim is to show the biggest models a 512 MB Function can run, even if they aren't the best.

**How we tested:**
- Pinned Hugging Face files.
- Each model runs the Superhero and Lead capture presets through the app (guided JSON + grounding), at temperature 0.
- Memory and speed were measured with llama-server on the Mac **CPU**, using Twilio-like settings: 1 thread, 2 slots, 2048 context, batch 64.
- macOS counts memory differently from Twilio: Granite shows 624 MB here but measured about 305 MB on Twilio. **Compare the rows with each other, not with 512 MB.**

| Model (file) | File | Mac RSS | Prompt / gen tok/s | Answers | Decision |
|---|---|---|---|---|---|
| SmolLM2 135M Q4_K_M | 105 MB | 307 MB | fastest | Superhero 4 only: 3 right, missed the yoga job | **Kept** (smallest) |
| Granite 4.0 350M Q4_K_M | 237 MB | 626 MB | 336 / 118 | 6/8 (superhero 5 + lead 3): geese as the food, "ASAP" as this quarter | **Kept** (default) |
| SmolLM2 360M Q4_K_M | 271 MB | 567 MB | ≈ Granite | Superhero 4 only: 3 right, yoga as the food | **Kept** |
| Qwen2.5 0.5B Q4_0 | 353 MB | 839 MB | 369 / 125 | 8/8 (superhero 5 + lead 3) | **Kept** (biggest; fits on Twilio with ~200 MB free) |
| Granite 4.0 H 350M Q4_K_M (hybrid) | 223 MB | 640 MB | ≈ Granite | Superhero 4 only: 3 right, missed the yoga job | Out: llama.cpp reused 0 of 180 prompt tokens (Granite: 148), so ~6 s per message on Twilio |
| Qwen3 0.6B Q3_K_M | 347 MB | 928 MB | 189 / 52 | 2/8 (superhero 5 + lead 3), mostly null fields | Out: slow, biggest memory (its prompt cache takes ~4× Granite's per token), poor answers |
| Qwen3.5 0.8B UD-IQ2_XXS | 338 MB | — | — | Junk text even unconstrained | Out |
| Qwen3.5 0.8B UD-IQ2_M | 372 MB | 841 MB | ~3.5× slower than Granite | Weaker than Granite (missed whole messages) | Out |

**On Twilio** (2026-11-02), all four kept models load and run. The warm-up, turn time and free memory for each are in [services/llm/README.md](../services/llm/README.md#models). Qwen2.5 0.5B fits with ~200 MB free and was again the only one with all 4 superhero answers right. Twilio's CPU changes the ranking: SmolLM2 360M was as fast as Granite on the Mac, but about 1.3–1.5× slower on Twilio.

**Licenses:** all Apache-2.0. Qwen ships a LICENSE file; the IBM and SmolLM2 repos tag it in their model card.

**Thinking mode:** none of the kept models has one. Qwen3 and Qwen3.5 do, but at Twilio's ~7 tokens/s a 100–500-token scratchpad doesn't fit a 10 s call.

## Decision models (2026-11-03)

Decision models ("System 1", a category since September 2026) answer typed questions about a message with a
probability for every answer, in one pass per question, with no text generation. llama.cpp b11976 serves them at
`/v1/systemone`. Kept: **Laya multilingual** and **Julia-1** ([services/llm](../services/llm/README.md#decision-models-system-1)).

**How we tested:** the choice and yes/no fields of six system-prompt-bench tasks, 118 answers (`research/decision-bench`,
Mac CPU, 1 thread). Granite with enforced JSON gets 63% of them. Then on Twilio (`research/twilio-bench`).

| Model | File | Mac: answers right | Twilio: 1 question | Decision |
|---|---|---|---|---|
| Laya English (Convai, 421M) | 252 MB (our Q4_0 of the official BF16) | **71–72%** | 4.3–5.8 s | Later: too slow unless questions run on parallel copies |
| Laya multilingual (Convai, 322M) | 357 MB (Q8_0) | 58–64%; support triage 75% | 2.0–2.6 s | **Kept** (default decision model, up to 2 questions) |
| Julia-1 (Supersonic Labs, 144M) | 168 MB (Q8_0) | 41–47% | 0.5–1.0 s | **Kept** (fast, up to 4 questions) |
| Decision-2.0 Kai 0.6B (vLLM Semantic Router) | 400 MB | — | — | Out: needs a llama.cpp fork |

**Also out:**
- **Fine-tuned versions:** laya-typed-decisions and OpenDecider-nano, which was trained on a benchmark's train split.
  We don't use fine-tunes.
- **Crivo:** CC-BY-NC.
- **OpenJev:** CC-BY-NC, and 27B.
- **Lev, Kev 4B, Clef, Intern-Decision:** 0.8B–27B, too big for 512 MB.

**Combining models:** averaging the probabilities of several models scored worse than Laya English alone (59–67%). A
vote of Laya English, Laya multilingual and Granite scored 72–74%, within noise, at 3 Services per message.

## Before that (2026-10-28 to 10-29, for the retired game demos)

The full write-ups, raw results and fine-tuning notes were removed with the games.

**Runtimes:**
- **onnxruntime-web** needed about 500 MB just to load SmolLM2-135M, because it unpacks 4-bit weights. Out.
- **llamafile** worked in a Function.
- **Native llama.cpp `llama-server` (b11976)** was faster and is what runs today ([twilio-runtime.md](twilio-runtime.md)).
- **Needle 3**, a separate tool-routing model, started too slowly inside a Function.

**Models ruled out then:**
- **LFM2.5 230M/350M:** good results, but the LFM Open License only allows commercial use under $10M revenue.
- **Falcon-H1-Tiny:** its license is unclear (it needs legal review).
- **MobileLLM-R1:** non-commercial license.
- **Gemma 3:** gated terms.
- **Gemma 4 E2B:** 2.3 GB+.
- **TinyLlama 1.1B (Q2):** drifted off character.
- **Danube3 500M:** gave generic replies.

**Granite 4.0 350M** became the default: it is Apache-2.0, was measured on Twilio (about 305 MB in llama-server, ~30 prompt / 6–7 generated tokens/s), and is reliable with guided JSON.
