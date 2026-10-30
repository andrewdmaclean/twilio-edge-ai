# Twilio LLM Games: Handoff

State as of 2026-10-29. Nothing in this repo is committed yet (only the initial commit exists).

**Outdated docs:**
- `docs/plan.md` and `docs/model-selection.md` describe earlier designs: SmolLM2 + Needle, then LFM2.5.
  **LFM is now ruled out by its license**, and Needle by its startup time on Twilio.
- This file is the current picture. The open model problem is in detail in [granite-prompting-problems.md](granite-prompting-problems.md).

## 1. What we're building

**Two small 90s-style browser games, powered by a small LLM running entirely inside Twilio Functions:**
- no outside model hosting;
- players control them by **SMS** or **phone** (Twilio `<Gather>` speech in, `<Say>` with ElevenLabs voices out);
- **Twilio Sync** pushes game state to the browser.

**The point is to show off a small LLM doing real work, not just tool calling.** The user's words: thinking,
planning, being an opponent, designing.

| Game | What the LLM does |
| --- | --- |
| **Tiny Tanks:** Worms-style artillery duel, 1 player vs AI | 1. Turns the player's commands into tool calls. 2. **Is the opponent:** each turn it reads its shot notebook and writes a short thought plus its shot. It learns within a match, and later across matches via Sync |
| **The Incredible Machine:** classic Rube Goldberg puzzles | 1. Turns the player's commands into tool calls. 2. **Is the puzzle designer** of an endless campaign. Every puzzle is checked by a simulator for solvability before it's used |

**Simplified designs (agreed 2026-10-29):**
- **Tiny Tanks:**
  - player tools `fire(angle, power)`, `move(direction, distance)`, `new_match()`;
  - one bullet type, no weapons;
  - the opponent picks angle and power, and its notebook shows only its **closest short** and **closest long** shots;
  - wind stays the same within a match.
- **The Incredible Machine:**
  - tools `place(part, relation, anchor)`, `remove(part)`, `run()`;
  - 8 parts: ball, ramp, bucket, balloon, fan, candle, trampoline, scissors;
  - 4 relations: above, below, left of, right of;
  - puzzle goals: get the ball into the bucket, pop the balloon, blow out the candle.
- **Both games** also have `ask_player(question)` and `not_a_command()`.

**Removed by the user:**
- trash talk and free conversation;
- weapons;
- `connect` and `adjust`;
- the old raccoon adventure prototype (`functions/lib/game.private.js`, `functions/tools/`) is to be retired.

**Fast follow (documented only):**
1. A version of the Incredible Machine with Twilio products as parts.
2. Then real Twilio account parts, for TwilioWorld learning missions.

## 2. Architecture (proven on Twilio)

**One Twilio Serverless Service per game, one domain each.**

**Size limit explained:** Lambda's 50 MB zipped upload cap applies to dependencies plus *private* assets only.
**Protected and public assets don't count.**
- The model (237 MB) and the llama.cpp runtime (13.3 MB gzipped) ship as **protected** assets, split into files
  of about 18 MB or less.
- The Function downloads them into `/tmp` with a signed request: `X-Twilio-Signature` computed from `context.AUTH_TOKEN`.
- The cold download (10.6 s) is spread across 2 calls, then 1 call starts llama-server (4 s).

**Runtime:**
- official llama.cpp **b11976** ubuntu-x64 `llama-server`, plus `libgomp.so.1` taken from a manylinux wheel;
- started with `-t 1 -c 1024 -b 128 -ub 128 -np 1 --no-warmup` (add `--jinja` for tool templates);
- warm calls reuse the running server and its prompt cache.

**Twilio Functions, measured:**
- x86_64, Amazon Linux 2023, glibc 2.34, node 24, 512 MB memory, 10 s per call, `/tmp` about 538 MB;
- a slow CPU share: generation is about 8–13× slower than an M-series Mac;
- a Function killed for memory or time returns HTTP 200 with an empty body and no logs;
- `@twilio/runtime-handler` must be **2.1.2** for node24. It isn't on public npm, so a fresh local install fails.
- Async handlers should return a `Twilio.Response`.

**Granite-4.0-350M Q4_K_M on Twilio:**
- about 30 prompt tokens/s and 7–8 generated tokens/s;
- with prompt caching, a turn takes 1.6–2.6 s; without it, 4.5–5.2 s;
- memory peaks at **489–498 MB of 512**.

Details are in `experiments/twilio-single-service/README.md`.

**Ruled out on Twilio:**
- onnxruntime-node and onnxruntime-web 1.31: the build fails;
- onnxruntime-web 1.22: works, but too much memory;
- llamafile: works, but slower than native llama.cpp;
- node-llama-cpp: about 700 MB of dependencies;
- **Needle 3**: `needle_init` compiles the tool grammars in 2–3 s for 0–1 tools, and over 10 s for the 4-tool
  tanks set, so it gets killed.

## 3. Model choice

**Granite-4.0-350M** (IBM, Apache-2.0, official GGUF), for every job. This is already a **Granite Nano**
model: the dense **instruct** variant, not the base checkpoint. IBM's [Nano repository](https://github.com/ibm-granite/granite-4.0-nano-language-models)
lists it alongside the H-350M and the larger 1B variants.

**License rule from the user:** only Apache/MIT-style licenses, verified at the source, that **don't need legal review**.

| Clean | Out |
| --- | --- |
| Granite-4.0-350M and H-350M, Qwen3-0.6B, SmolLM2, Baguettotron, Needle | LFM2.5 (revenue cap), MobileLLM (non-commercial), Gemma (custom terms) |

**Needs review:** Falcon-H1-Tiny ("Falcon-LLM License"; the TII terms require an acceptable use policy and attribution).

**Runtime licenses:** llama.cpp, koffi, onnxruntime and runtime-handler are MIT; tokenizers is Apache-2.0.

**Tested and dropped for quality:** SmolLM2-135M/360M, Falcon-H1-Tiny, Granite-H, Qwen3-0.6B (too big/slow).

## 4. Current results (unmodified Granite, no fine-tuning)

Everything runs through llama.cpp with a **GBNF grammar** constraining the output, so the format is always valid.

**Commands use:**
- IBM's own `<tools>` prompt format (via `--jinja`);
- `null` for values the player didn't say, with game code asking for them (`games/shared/commands.js`);
- input lowercased, and number words turned into digits.

| Job | Best score | Notes |
| --- | --- | --- |
| Tiny Tanks commands | **67/74 (91%)** | Variant B (cue words) + 10 balanced examples |
| Incredible Machine commands | 74/86 (86%) in round 1; **53–64/91** after the round 2 changes | Regressed. Clear commands come back as `not_a_command`, and locations are made up. Cause not confirmed: probably the example mix |
| Tank opponent | Format 25/25; as good as a simple aiming rule 13/25, 5 direct hits | 8 examples. **The new closest-short/long notebook isn't scored yet** |
| Puzzle designer | 19/19 valid JSON | JSON-schema constraint + 8 examples. Solvability untested (no simulator yet) |

**Key learnings:**
- IBM's native tool format beats a compact custom prompt.
- The grammar must not cap values or force invented ones. Allow `null` and any number, then check in code.
- Unbalanced few-shot examples make the model copy them; balanced ones (2 per answer type) help.

## 5. Open problems

**Review update, 2026-10-29:** [Matched prompt experiments](benchmarks/granite-null-prompting.md) scored Machine
validation B at 58/85, explicit-null E at 47/85, and relation/missing-slot-balanced F at 64/85. F still gets only
1/10 incomplete placements exactly right and hurts chat/waiting cases, so it is not promoted. The review also
found normalized train/split overlap and a context mismatch: local evaluation uses 2048 tokens, while B's
Machine prompt averages 1039 tokens before its answer, exceeding Twilio's tested 1024 context. Reports and
exact extraction metrics are now available. Compact output referencing input word positions was subsequently
tested and rejected: Machine scored 18/85, or 33/85 with typed constraints, versus F's 64/85. The user requested
restoring the prior approach; the word-reference code and evaluator hooks have been removed. Keep Granite's
native JSON tool-call format. Raw results remain linked in the experiment report.

1. **The Incredible Machine command regression.** See the prompting doc. The user wants prompt engineering before any fine-tune.
2. **Cold start with long prompts:**
   - the best prompts are about 1,000 tokens, which is 33 s to read on a cold container (limit 10 s);
   - best idea: precompute the KV cache on a Mac and ship it as an asset, using llama-server slot save/restore
     (`--slot-save-path`);
   - or warm the cache in chunks across several calls.
3. **Memory headroom** (498/512 MB). Try `-c 512`, IBM's Q3_K_M (208 MB), and keep Node lean.
4. **Puzzle generation:** up to 160 output tokens is over 10 s on Twilio. Generate across several calls, or
   ahead of time in the background, and validate with the simulator, which isn't built yet.
5. **Not built yet:**
   - the games themselves (browser, physics, simulator);
   - Sync state;
   - the SMS and voice webhooks;
   - the Service per game.

## 6. Next steps (suggested)

1. Fix the machine regression with prompting. The user said "no fine tune yet". Ideas:
   - pick examples so each answer type, including `place` with `null`, appears twice;
   - two-step decoding (tool name, then arguments);
   - log-probability scoring of tool names.
2. Score the opponent with the new notebook.
3. Solve the cold-start prefix (KV cache file) and measure it on Twilio.
4. If commands stay under about 90%: a short **commands-only** LoRA (about 2,500 examples, one pass, about 160
   steps, about 20 min on the Mac's GPU).
   - Scripts are ready: `scripts/finetune-granite-games.py` and `scripts/convert-granite-lora.sh`.
   - The adapter loads with `--lora` on IBM's unmodified Q4_K_M.
5. Build Tiny Tanks first: physics are in `games/tanks/physics.js`, then Sync, SMS and voice.

## 7. Files

| Path | What |
| --- | --- |
| `games/tanks/physics.js` | Tank ballistics, shared by the game and the data generator |
| `games/shared/tools.js` | Command tool definitions for both games |
| `games/shared/grammars.js` | GBNF grammars, `toolCallGrammar()`, puzzle JSON schema |
| `games/shared/commands.js` | `normalize()` input cleanup, `check()` call validation and questions |
| `experiments/prompt-variants/*.js` | Prompt variants A–D |
| `scripts/gen-granite-data.cjs` | Generates `data/granite-games/{train,validation,test}.jsonl` (train = the example pool; nothing is trained) |
| `scripts/eval-granite-games.cjs` | Scoring through local llama-server, e.g. `--variant b-cues --shots 10 --constrain --tasks tanks-commands,machine-commands` |
| `scripts/eval-granite-tools.cjs` | Earlier test of native tool calling on the 13 hand-written examples |
| `scripts/finetune-granite-games.py`, `scripts/convert-granite-lora.sh` | LoRA training and GGUF conversion (not used yet) |
| `scripts/download-granite-base.sh`, `scripts/fetch-llama-converter.sh`, `scripts/download-shortlist.sh` | Downloads (the user runs them) |
| `scripts/build-llamacpp-bundle.sh` | Builds the Twilio llama.cpp bundle (`hf/llamacpp-bundle/`) |
| `experiments/twilio-llamacpp/`, `experiments/twilio-single-service/` | Twilio deploy experiments and measurements |
| `hf/` (not in git) | `granite-4.0-350m/` (full weights), `shortlist/granite-4.0-350m-Q4_K_M.gguf`, `llamacpp-bundle/`, `llama-src/` (converter), `needle3.cact` |

The other session also put files in `hf/` (`danube`, `gemma4`, `granite350`, `qwen35`, `tinyllama`) and
`docs/benchmarks/`. Leave them alone unless the user says otherwise.

**Local llama.cpp for the Mac:** the b11976 macOS build. It lived in a session scratch folder, so it may need
re-downloading; set `LLAMA_SERVER` to its `llama-server`.

## 8. Twilio account state (profile "Andrew")

- **My test Service `twilio-llm-single` was deleted** after measuring.
- **Services from the other session still exist and are untouched:** `twilio-lfm-2601d6-w1` to `w6` and
  `twilio-needle-2601d6`. Ask the user before removing them.

## 9. Working with this user

- **Shell commands:** give short lines or a script. Long pasted commands wrap and break.
- **Downloads and deletions:** the permission system often blocks these for the assistant. Put them in a script
  in `scripts/` for the user to run.
- **Public deploys:**
  - ask first, stating how many Services and public domains will be created;
  - prefer **one Service**;
  - delete by exact SID right after testing.
- **Don't do these:**
  - Studio;
  - regex or keyword routing;
  - the LLM writing free-form narration or copy;
  - "generate from user request" features;
  - judging or rating tools;
  - pretend tools.
- **Research, don't recall:** cite sources, and check licenses at the source.
- **Recommendations:** give one, not long option lists. Avoid repeated multiple-choice questions.
- **Long training runs:** the user dislikes them. Prefer prompt engineering, and say up front how long anything will take.
- **Others' work:** don't delete other sessions' files or Services.
