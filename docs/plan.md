# Twilio LLM Games: Plan

Oct 28, 2026 · Living version: https://claude.ai/artifact/CNa6QVjboSFbVYfdtdHjb8

> **Status (2026-10-28):** This document preserves the initial SmolLM2 + Needle architecture and game concepts. It is not the current implementation plan. The active direction is LFM2.5-350M Q4 under native llama.cpp inside Twilio Functions, with game-specific validation. A matched local tool-call bake-off favored LFM over Needle, but the combined Needle-then-LFM Function experiment did not meet its startup deadline. Current results and the proposed LFM LoRA pass are in [model selection](model-selection.md) and [fine-tuning](finetuning/README.md).

## Overview

We are building two browser physics games that run two small language models entirely inside Twilio Functions, with no outside model hosting. Players control them by SMS or a phone call.

- **Needle 3** (Cactus Compute, 35 MB) turns what the player says into game actions, in about 70 ms.
- **SmolLM2-135M-Instruct** (104 MB after our shrink) is the star: it plays the opponent in one game and designs every puzzle in the other.
- **Code** owns the rules and validates everything SmolLM2 produces, so a bad generation never reaches the player.

The games are **Tiny Tanks**, a Worms-style artillery duel, and a **classic Incredible Machine** puzzle game. A version of the Incredible Machine with Twilio products as parts follows, and both games feed a TwilioWorld learning track.

## Constraints and key findings

Both models fit Twilio's limits only on native engines and with SmolLM2 shrunk to 104 MB. Timings below are from a MacBook; expect Twilio to be several times slower until we measure it.

| Limit | Value | Impact |
| --- | --- | --- |
| Execution time | 10 s per invocation | Cold start plus work must fit; SmolLM2 runs in its own Function |
| Private assets | 10 MB per file, 50 per build | Models split into 9 MB chunks: Needle 4, SmolLM2 12 |
| Dependencies | 512 MB per build, no native compilation | onnxruntime-node and koffi ship prebuilt binaries; about 300 MB total |
| Runtime | node22 is 22.14, node24 is 24.14 | Use node24 |
| Memory | Not documented, likely 512 MB | Both models in one process use about 450 MB; keep them apart |
| Concurrency | 30 per account | Batch AI decisions into one call per turn |

| Finding | Result |
| --- | --- |
| Needle engine | The official native engine (libneedle via koffi) scores 29/32 on Needle's own productivity suite at about 100 ms per call. The cactus-needle npm WASM build scores 21/32 at about 700 ms. |
| SmolLM2 runtime | Native onnxruntime-node is about 6x faster than onnxruntime-web: 15 to 20 tokens/s vs 3 to 4. |
| SmolLM2 size | The stock q4 export leaves the 113 MB embedding table in fp32. Re-quantizing it to 4-bit cuts the model from 182 MB to 104 MB and memory from about 690 MB to 320 MB. |
| 135M vs 360M | 360M writes clearly better but takes 3.5 to 12 s per reply and about 560 MB. Decision: fine-tune 135M. |
| Needle tool design | Five tools at most, arguments copied word for word, a behavior-style system prompt, triggers per tool, and drop calls the engine marks ungrounded. |
| Free-form copy | SmolLM2 writing replies or narration drifted from the facts. It only generates output that code can check. |

The Needle engine for Linux x86\_64 is published but not yet tested on Twilio, and we do not know whether Functions run on x86\_64 or arm64.

## Shared core architecture

Both games share one pipeline: the phone sends commands to Twilio Functions, Needle and the game rules turn them into moves, and Sync pushes the result to the browser.

```mermaid
flowchart LR
  phone[Player phone<br/>SMS or a call] -->|text or speech| ctrl
  ctrl -->|reply / ElevenLabs Say| phone
  subgraph twilio[Twilio account]
    ctrl[Control Functions<br/>/sms and /voice] --> turn[Turn Function<br/>Needle + game rules]
    turn <--> smol[SmolLM2 Function<br/>opponent or puzzle designer]
    turn --> sync[Sync<br/>state Document + move Stream]
    assets[Assets<br/>model chunks, browser page]
  end
  sync --> browser[Browser page<br/>physics canvas, reacts only to Sync]
```

SmolLM2 runs in its own Function so the Needle Function stays small and fast. The browser page reacts only to Sync, so any way of writing to Sync (our Functions, the console, a learner's own code) moves the game.

| Piece | Role |
| --- | --- |
| Control Functions | /sms and /voice. Voice uses Gather with speech input and ElevenLabs Say for short confirmations built from game state. SMS state uses Twilio cookies. |
| Turn Function | Runs Needle (native engine via koffi, at most 5 tools per game) and the game rules, then writes to Sync. |
| SmolLM2 Function | Runs the fine-tuned 135M model on onnxruntime-node. Code validates every output and falls back to a code result. |
| Sync | A Document holds game state; a Stream carries moves. |
| Assets | Private: model chunks, tokenizer, engine library. Public: the browser page. |
| Browser page | 2D physics canvas, plus an overlay that shows each Needle call. |

## Game 1: Tiny Tanks

A Worms-style artillery duel where SmolLM2 is your opponent. Two tanks sit on destructible hills with wind; players alternate shots until one tank runs out of health.

**Your turn.** Text or say a move. Needle turns it into a tool call, a Function resolves the shot with shared physics code, and the result goes to Sync for the browser to animate.

| Needle tool | Example |
| --- | --- |
| fire(angle, power) | "angle 45, power 70" |
| move(direction, distance) | "move left a bit" |
| select\_weapon(weapon) | "switch to the bouncer" (shell, bouncer, cluster) |
| new\_match() | "rematch" |

**SmolLM2's turn.**

1. The Function describes the situation as text, for example: "Enemy 440 px left, 40 px higher, wind 3 left, your last shot landed 35 short."
2. SmolLM2 writes its move in English, such as "angle 48, power 66". It is shown on screen and spoken in an ElevenLabs voice on calls.
3. Needle parses SmolLM2's move exactly as it parses the player's, and the shot fires.

**Training.** A code aiming bot plays thousands of simulated rounds. SmolLM2 is fine-tuned on situation-to-adjustment pairs from those rounds, so it misses, corrects and closes in. Difficulty comes from added aim noise.

**Validation.** If SmolLM2's move does not parse to a valid shot, the aiming bot fires instead. Its output is about 10 tokens, roughly 1 s per turn on the Mac.

**Twilio pieces.** Match state is a Sync Document, shots go on a Sync Stream, and a turn Function runs Needle and the physics. SMS replies read like "Angle 45, power 70: 30 px short."

## Game 2: The Incredible Machine (classic)

A Rube Goldberg physics puzzle game where SmolLM2 designs an endless, steadily harder campaign. Each puzzle has a goal, a board with fixed parts, and a parts bin. Players place parts by voice or text, run the machine, watch the chain reaction, and adjust.

**Parts (v1, about 10).** Ball, bowling ball, ramp, bucket, balloon, rope with pulley, trampoline, fan, scissors, candle, and a conveyor with motor.

**Goals.** For example: get the ball into the basket, pop the balloon, light the candle.

| Needle tool | Example |
| --- | --- |
| place(part, relation, anchor) | "put the ramp under the bucket" |
| connect(from, to, with) | "tie the balloon to the lever with rope" |
| adjust(part, change) | "move the trampoline a bit left", "flip the ramp" |
| remove(part) | "take out the fan" |
| run() | "run it" |

Code turns a relation and anchor ("under the bucket") into the nearest valid position on the board.

**SmolLM2's role.** It writes each puzzle: the goal, the fixed parts and the parts bin. Players never ask for a puzzle; the next one is generated in the background while they solve the current one.

**Training.** Code builds a working machine, then removes some parts, which gives a puzzle with a known solution. Thousands of these pairs teach SmolLM2 the compact board format and what a fair puzzle looks like.

**Validation.** The simulator solves every generated puzzle with the removed parts before a player sees it. Unsolvable puzzles are discarded; after repeated failures a code-generated puzzle is used.

**Generation pattern.** The browser requests the puzzle a few objects at a time from the generation Function, so no single call exceeds 10 s and no Function triggers another.

**Twilio pieces.** The board is a Sync Document and placements go on a Sync Stream. Physics runs in the browser, which writes the win or loss back to Sync.

## Fast follow: Twilio parts

After the classic game works, we swap in Twilio products as contraption parts whose physics mirrors what each product does. The board, simulator and puzzle generator stay the same. This is documented, not yet built.

**Stage 1: Twilio products as parts.** Start with the first six, then add the rest.

| Part | Looks like | Behaves like the product |
| --- | --- | --- |
| Phone Number | A launcher | Starts the chain: an incoming message ball pops out |
| Webhook | A pneumatic tube | Carries a ball from a trigger to where it is aimed |
| Function | A machine box | Transforms the ball: recolors, splits or stamps it with data |
| Sync Document | A scale or bucket | Holds state; stays tipped once filled and other parts can read it |
| Studio Flow | A switch track | Branches left or right on the ball's color or label |
| Messaging Service | A splitter | Fans one ball out into several outgoing balls |
| Sync Stream (later) | A conveyor | Moves items along in order, in real time |
| TaskRouter (later) | A sorting machine | Routes balls into the right agent bin by attributes |
| Verify (later) | A locked gate | Opens only for a ball with the matching code |
| Voice Say (later) | A speaker | Makes a sound that triggers sound-activated parts |
| Event Streams (later) | A tripwire | Watches for an event and signals another part |

Example puzzle: "Get the customer's message to the Spanish-speaking agent." The player places a Phone Number, a Webhook, a Function that detects language and recolors the ball, and a Studio Flow that branches on color into the right TaskRouter bin.

The hard part is design: each part must be fun as physics and true to the product.

**Stage 2: parts backed by the real account.** In TwilioWorld missions, a few parts only work once the player has configured the real resource. The Phone Number part fires when a real SMS reaches the player's number, the Function part runs their deployed code, and the Sync Document part shows their real document.

## Learning track: TwilioWorld missions

Players learn by building the pieces these games run on in their own account; TwilioWorld checks the result, not the method, and the game reacts on screen.

**What TwilioWorld does today.** The tw-run CLI command checks that the account is not production, creates a restricted API key with only the mission's permissions (7-day expiry), and deploys a mission proxy Function. The TwilioWorld server then calls the proxy with signed, single-use requests to set up a broken Studio Flow, subscribe Event Streams to flow executions, read the player's flow, and read phone number webhooks.

**Same pattern for new missions.** Setup creates a missing or broken piece, the player fixes it, and TwilioWorld watches through Sync Service webhooks pointed at its server plus proxy reads.

| Mission | Player does | TwilioWorld watches | On screen |
| --- | --- | --- | --- |
| Power on | Creates a Sync Document with power on | Sync Service webhook | The game lights up |
| Remote control | Publishes moves to a Sync Stream | Sync Service webhook | A tank fires or a part drops |
| The text pipe | Writes an SMS Function that writes to Sync and points the number's webhook at it | Phone number read, Serverless build read, Sync webhook | Texting the number plays the game |
| Debug shift | Fixes a broken Function deployed by setup, using logs | Proxy test call plus the expected Sync change | The jammed machine runs |
| Give it a brain | Adds Needle as chunked private assets and calls it from the Function | Sync webhook shows parsed commands | Plain-English control works |
| Pick up the phone | Writes a voice Function with Gather and ElevenLabs Say | Number voice URL plus Sync changes from a call | Voice control works |
| Finale | Deploys the SmolLM2 opponent or puzzle designer into their own Function | Generated moves or puzzles arrive in Sync | Their own LLM plays or designs |

**To verify first.** Whether restricted keys cover the Sync and Serverless reads each mission needs; where the game screen lives (TwilioWorld's site fed by webhooks is simplest); and whether Event Streams adds anything over Sync webhooks.

## Build order, status and open questions

Next up is the shared core; the model runners and Needle tooling already exist in the repo, uncommitted.

1. **Shared core.** SMS and voice Functions, Sync state and stream, Needle and SmolLM2 runners as private Functions, model chunking into 9 MB private assets, an asset size check, and a browser page served as a public asset.
2. **Tiny Tanks.** Physics, aiming bot, training data, SmolLM2 opponent fine-tune, ONNX export and shrink.
3. **Classic Incredible Machine.** Parts and simulator, procedural puzzle builder, solver check, SmolLM2 designer fine-tune.
4. **TwilioWorld missions** built from these pieces.
5. **Fast follow:** Twilio products as Incredible Machine parts, then real-account parts.

**Already in the repo (uncommitted).**

- functions/lib/needle.private.js: Node binding for the native Needle engine.
- functions/lib/smol.private.js: SmolLM2 runner with sampling, repetition control, few-shot prompts and a deadline guard.
- scripts/shrink\_smol.py, scripts/download-smol.sh, scripts/fetch-needle-engine.sh: model prep.
- scripts/needle-reference.cjs and scripts/needle\_reference.py: Needle's own test suites on both engines.
- Earlier prototypes to retire: the raccoon adventure (functions/lib/game.private.js, scripts/play.cjs) and the old tools module.

**Open questions.**

- [ ] Does Twilio run Functions on x86\_64 or arm64, and does the Linux libneedle load there?
- [ ] What is the real memory limit, and do Functions in one Service share a process?
- [ ] How much slower is Twilio's CPU than the Mac? One probe deploy answers this.
- [ ] Does node24 need runtime-handler 2.1.2, which is not on npm yet?
- [ ] Can a fine-tuned 135M produce valid puzzles and good shots often enough? Test early with a small training run.
