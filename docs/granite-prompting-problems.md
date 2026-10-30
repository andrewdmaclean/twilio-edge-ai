# Getting a 350M model to parse game commands reliably, without fine-tuning

I'm building two small 90s-style browser games, controlled by SMS and voice, with a small LLM running **inside
Twilio Functions**. I'm stuck on making the LLM turn player messages into game commands reliably, using
prompting only (no fine-tuning yet). I'd like ideas.

## Setup (fixed)

- **Runtime:** Twilio Functions, which is AWS Lambda: x86_64, 512 MB memory, 10 s per call, a slow share of one CPU.
- **Inference:** native llama.cpp `llama-server` b11976, 1 thread, `--jinja` (the model's own chat template),
  `cache_prompt` on, greedy decoding (temperature 0).
- **Model:** IBM **Granite-4.0-350M**, the official Q4_K_M GGUF (237 MB), Apache-2.0. Licenses must be
  Apache/MIT-style with no legal review, which rules out LFM, Gemma, MobileLLM, Falcon-H1-Tiny and others.
- **Speed measured on Twilio:**
  - about 30 prompt tokens/s and 7–8 generated tokens/s;
  - with prompt caching, a fixed prefix (system prompt, tools, examples) is almost free after the first call, but
    each new token in the player's message costs about 33 ms;
  - one call has to finish in about 2–3 s.
- **Memory:** 489–498 MB of the 512 MB is used. There's no room for a second model.
- **Rules:** the LLM must make the decision. No regex or keyword routing to pick the command. Code may tidy the
  input and validate the output.

## The command task

The player sends free text, or speech already turned into text. The model must output exactly one tool call.

| Game | Tools |
| --- | --- |
| Tiny Tanks (artillery) | `fire(angle 0-90, power 0-100)`, `move(direction left/right, distance 0-100)`, `new_match()` |
| The Incredible Machine | `place(part, relation, anchor)`, `remove(part)`, `run()` |

- **Machine values:** 8 parts (ball, ramp, bucket, balloon, fan, candle, trampoline, scissors); relations above,
  below, left of, right of.
- **Players use synonyms:** "on top of" and "on" mean above, "under" means below.
- **Both games also have:** `ask_player(question)` and `not_a_command()` for chat, "wait" and "hold on".

**How it's prompted now:**
- the tools go in Granite's own `<tools>` system prompt, the format IBM trained it on;
- a **GBNF grammar** forces output of the form `<tool_call>\n{"name": "fire", "arguments": {"angle": 42, "power": 83}}\n</tool_call>`,
  with enums for fixed values;
- **round 2 added three things:**
  - any value may be `null` ("not said");
  - integers can be 0–999;
  - game code turns `null` or out-of-range values into a question ("What angle?", "Angle must be 0 to 90").
- **Input cleanup:** the message is lowercased and number words become digits ("sixty seven" becomes "67").
- **Examples:** optionally, worked examples go in as earlier user/assistant turns, picked round-robin across answer types.

## Results (exact match on held-out generated test messages)

**Prompt variants:**
- **A, baseline:** short tool descriptions in IBM's format.
- **B, cue words:** each description lists player phrases, e.g. "angle/degrees and power → fire".
- **C, plain list:** a plain-English tool list in the system prompt, no JSON schemas, much shorter.
- **D, restate first:** the grammar makes the call start with `"heard": "<key words>"` before the tool name.

**Round 1** (grammar capped numbers at 100; no null; 64 tanks and 86 machine cases):

| Variant | 0 examples: tanks / machine | 10 examples: tanks / machine |
| --- | --- | --- |
| A | 43/64, 61/86 | not run |
| B | 40/64, 60/86 | 43/64, 72/86 |
| C | 32/64, 43/86 | 46/64, 56/86 |
| D | 37/64, 36/86 | 43/64, **74/86** |

**Round 2** (null allowed, 0–999, range check in code, lowercase, number words to digits; new test set with 74
tanks and 91 machine cases; 10 examples):

| Variant | Tanks | Machine |
| --- | --- | --- |
| A | 54/74 | 54/91 |
| B | **67/74 (91%)** | 53/91 |
| C | 59/74 | 64/91 |
| D | 64/74 | 63/91 |

Unmodified Granite with IBM's native tool calling and no grammar scored **5/13** on an earlier hand-written set.
The failures there were broken JSON wrapping, refusals ("I don't have a weapon selection tool"), and answering in
prose.

## The problems

1. **The Incredible Machine got worse in round 2:** from 72–74/86 to 53–64/91, while Tiny Tanks improved.
   - **Example:** clear commands come back as `not_a_command`: "drop the fan below the ramp",
     "take out the balloon", "no candle".
   - **The opposite also happens:** "lol thanks" and "go" become `place(...)`.
   - **Values still made up:** even with `null` allowed, "place the bucket" becomes `place(bucket, left of, candle)`.
   - **Suspected cause, not confirmed:** the example mix changed. Missing-value examples used to be
     `ask_player` calls; now they're `place(..., null)` calls, so there are fewer distinct example types.
   - **Another suspect:** lowercasing the input.
2. **The best setup differs per game:** B for Tiny Tanks, C/D for the Machine. There's no single winner, and
   differences of ±5 cases may be noise.
3. **Worked examples help sometimes and hurt sometimes:**
   - an unbalanced set of 8 made commands worse, because the model copied the nearest example;
   - a balanced set of 10 (2 per answer type) helped.
4. **Remaining genuine misreads:** "66 and 17?" becomes `not_a_command`, "Try angle 26 with power 58" becomes
   `move(left, 26)`, and angle and power get swapped.
5. **Cold start:** IBM's tool format plus 10 examples is about 1,000 prompt tokens.
   - **Warm container:** the prefix is cached, so a call is fast.
   - **Cold container:** the first call must process the whole prefix, about **33 s** at 30 tokens/s. That's far
     over the 10 s limit, and not yet solved.
   - **Ideas:**
     - warm the cache in chunks across several calls;
     - precompute the prefix's KV cache on a Mac and ship it as a file, using llama-server's slot save/restore
       (`--slot-save-path`);
     - use a shorter prompt.

## Other jobs (for context; these work better)

- **Tank opponent:**
  - it reads a notebook ("Target 505 px left, wind 1 left; closest short: angle 45, power 69, 9 px short;
    closest long: angle 45, power 73, 49 px long") and writes "Thought: … / Shot: angle A, power P";
  - with a grammar the format is right 25/25, and with 8 examples it was as good as a simple aiming rule
    13/25 times, with 5 direct hits;
  - that was with an older notebook; the closest-short/long version isn't scored yet.
- **Puzzle designer:** writes puzzle JSON. With a JSON-schema constraint plus 8 examples, all 19 were valid
  (structure only; solvability is checked by a simulator later).

## What I'd like ideas on

- Prompting or decoding tricks that help a 350M model **choose the right tool**. Ideas I have:
  - two-step decoding: first constrain to just the tool name, then fill in the arguments;
  - scoring each tool name by log-probability;
  - how to order the tools;
  - how to word the system prompt.
- How to choose and order few-shot examples for one-tool-call tasks, including whether one fixed example set or
  examples retrieved per message is better. Retrieval would break the cached prefix.
- Whether `null` and "ask" options make small models more or less reliable.
- Whether a different small model with an Apache-2.0 license, about 500M parameters or less, GGUF, would be clearly
  better at this.
- When to stop prompting and do a short LoRA on about 2,500 command examples.

## Files (repo: twilio-llm)

| Path | What it is |
| --- | --- |
| `games/shared/tools.js` | Tool definitions |
| `games/shared/grammars.js` | GBNF builder and grammars |
| `games/shared/commands.js` | Input cleanup and call checks |
| `experiments/prompt-variants/{a-baseline,b-cues,c-plain,d-restate}.js` | The variants |
| `scripts/gen-granite-data.cjs` | Generated test messages and the example pool |
| `scripts/eval-granite-games.cjs` | Scoring (`--variant X --shots N --constrain --tasks tanks-commands,machine-commands`) |
| `experiments/twilio-single-service/README.md` | Twilio measurements |
