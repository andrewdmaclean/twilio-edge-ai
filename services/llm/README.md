# twilio-llm

A small language model running **inside a Twilio Function**, with no outside AI service. It answers:
- **SMS** and **phone calls** to your number;
- an **OpenAI-compatible API**, or for decision models a **TypeSafe-compatible decisions API**.

A **playground** lets you edit what it does and watch every reply arrive.

The default model is IBM Granite 4.0 350M. Three more text models and two **decision models** can be added one at a
time (see [Models](#models) and [Decision models](#decision-models-system-1)).

## What it does

One Twilio Serverless Service, `twilio-llm`:

| Path | What |
|---|---|
| `/playground.html` | Generative LLM playground for text and JSON extraction. |
| `/systemone.html` | System 1 playground for classification, scoring and probabilities. |
| `/sms` | The number's SMS webhook (Twilio-signed). |
| `/voice` → `/voice-turn` → `/voice-answer` | The number's call webhook: greet, listen, say "One sec.", answer, listen again. `/voice-warm` loads the model while a caller waits. |
| `/v1/chat/completions`, `/v1/models` | OpenAI-compatible, with `Authorization: Bearer <API key>`. |
| `/v1/systemone` | Decisions (TypeSafe-compatible), same key. Only while a decision model is live. |
| `/config`, `/playground-run`, `/warm`, `/sync-token` | Used by the playground. |

How the API answers:
- **Without a system message:** with the live setup.
- **With your own system message:** with your prompt, optionally using `response_format: {type: "json_schema"}` for flat schemas.
- **Not supported:** streaming and tools.

**The setup** is one Sync Document, `config`. It holds:
- the system prompt;
- Text or JSON fields, or the questions of a Decide setup;
- examples;
- the reply template;
- the call greeting;
- temperature and max reply length;
- the model.

Both pages use the same playground key, live log and deployment. Each page filters the models, presets and code examples for its demo. Navigation keeps editor drafts in the current browser tab and leaves the live setup unchanged.
- **Save & go live** writes it, and every SMS, call and API request reads it.
- **Run** or **Classify** tries edits on the live model. To use a different model, choose **Save & go live** first. This also switches SMS, calls and the API.

**The log:** every model turn goes to the Sync List `turns` for 24 hours. Each entry holds the source, input, model output, reply and timing. It never holds phone numbers, call or message SIDs, or API keys.

## How a reply is made

1. **The prompt:** the setup becomes the system prompt, then the examples as earlier turns, then the message.
2. **Guided decoding** (`scripts/guided-decode.cjs`):
   - **JSON mode:** a grammar holds the model to your fields. Code writes the brackets and names; the model only picks values. That's about 10 model steps per reply.
   - **Text mode:** the model writes every token.
3. **The reply:**
   - **JSON mode:** "Only keep words they actually said" turns invented text values into null. The reply template then builds the reply from the fields:
     - `{field}`, `{field:upper|lower|title}` and `{field?Fallback}`;
     - text in `[ ]` is dropped when a field in it is empty.
   - **Text mode:** the model's text is the reply.
4. **Prompt caching:** each Function copy reads the live setup's prompt once and keeps it (llama-server slot `main`). Playground edits and API callers' own prompts use slot `api`, so they never push the live setup out.

A **Decide setup** skips steps 1–2 and 4. llama-server's `/v1/systemone` answers its questions about the message, each
with a probability for every option. The answers fill the same reply template. See [Decision models](#decision-models-system-1).

## Run it on your Mac

```
bash scripts/fetch-llama-macos.sh
node services/llm/model.cjs fetch granite-4.0-350m
npm run llm:local
```

Open [Generative LLM](http://localhost:3002/playground.html#key=local) or [System 1](http://localhost:3002/systemone.html#key=local). To run both demos in turn, also fetch a decision model with `node services/llm/model.cjs fetch laya-multilingual` and reload. The API is http://localhost:3002/v1, with key `local`.

How the local version differs:
- **Models:** every model downloaded to `hf/models/` shows up in the Model menu (`node services/llm/model.cjs fetch <id>`).
- **Sync** is held in memory, so a saved setup resets when you restart.

## Deploy to Twilio

You need:
- the Twilio CLI with the serverless plugin;
- `.env` with `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` and `LLM_PHONE_NUMBER` (the Twilio number to connect);
- the llama.cpp Linux bundle in `hf/llamacpp-bundle/` (`scripts/build-llamacpp-bundle.sh`).

```
bash services/llm/setup.sh
```

The first run creates the pieces below. Later runs reuse them and redeploy.

| Created | Notes |
|---|---|
| Serverless Service `twilio-llm` | One public `*.twil.io` domain. Deployed with `twilio serverless:deploy`, carrying Granite. |
| A Sync Service | Holds the setup and the turn log. Not public. |
| An API key | Signs the playground's Sync tokens. |
| The number's SMS and voice webhooks | Set to the Service. The number is `LLM_PHONE_NUMBER` in `.env`. The previous webhooks are saved for teardown. |

**Secrets** stay in `.deploy/llm/.env`, which is git-ignored:
- `PLAYGROUND_KEY`;
- `API_TOKEN`, the `/v1` key. It is never printed or sent to the page.
- `API_KEY` and `API_SECRET`.

`setup.sh` prints both playground links (the playground key is after `#`, which never reaches the server) and the command that loads the API key into `$TWILIO_LLM_API_KEY`.

- **Rotate the API key:** delete the `API_TOKEN` line in `.deploy/llm/.env` and re-run `setup.sh`.
- **Remove everything:** `bash services/llm/teardown.sh`. It deletes the Service, Sync Service and API key by exact SID, puts the number's webhooks back, and deletes `.deploy/llm`.

## Models

| id | Model | File | Notes |
|---|---|---|---|
| `granite-4.0-350m` | IBM Granite 4.0 350M, Q4_K_M | 237 MB | Default. Ships with every deploy. |
| `smollm2-135m` | Hugging Face SmolLM2 135M, Q4_K_M | 105 MB | Smallest and fastest. Weaker answers. |
| `smollm2-360m` | Hugging Face SmolLM2 360M, Q4_K_M | 271 MB | The weakest; its answers vary between runs. |
| `qwen2.5-0.5b` | Qwen2.5 0.5B Instruct, Q4_0 | 353 MB | The biggest a Function runs here. Best answers. |
| `laya-multilingual` | Convai Laya multilingual, Q8_0 | 357 MB | Decision model. More accurate. Up to 2 questions. |
| `julia-1` | Supersonic Labs Julia-1, Q8_0 | 168 MB | Decision model. About 3× faster, less accurate. Up to 4 questions. |

Measured on Twilio (2026-11-02), Superhero setup, 4 messages each:

| Model | Warm-up from cold | Turn | Free memory once loaded | Answers right |
|---|---|---|---|---|
| Granite 4.0 350M | 29 s | 2.9–3.2 s | 245 MB | 3 of 4 |
| SmolLM2 135M | 19 s | 1.9–2.2 s | 388 MB | 2 of 4, 2 partly |
| SmolLM2 360M | 36 s | 3.2–4.8 s | 330 MB | 1–2 of 4 |
| Qwen2.5 0.5B | 46 s | 3.9–4.5 s | ~200 MB | 4 of 4 |

Decision models, measured on Twilio in a test Service (2026-11-03, `research/twilio-bench`), one message per call:

| Model | Warm-up from cold | 1 question | 2 questions | Free memory once loaded | Support triage (team, urgency) |
|---|---|---|---|---|---|
| Laya multilingual | ~28 s | 2.0–2.6 s | 3.6–5.1 s | 344 MB | 10/12, 8/12 |
| Julia-1 | ~19 s | 0.5–1.0 s | 1.3–2.0 s | 337 MB | 8/12, 7/12 |

Adding a model took 45 s (SmolLM2 135M) to 1 min 49 s (Qwen2.5 0.5B).

All four are Apache-2.0, pinned to a Hugging Face revision and SHA-256 in `lib/models.cjs`.

```
bash services/llm/model.sh list               # what is in the Service
bash services/llm/model.sh add smollm2-360m   # download (checksum-checked), upload, redeploy
bash services/llm/model.sh remove smollm2-360m
```

**How `add` works:**
- It uploads only that model, as protected 20 MB pieces at `/models/<id>/NN.bin`.
- It builds from the deployed build plus those pieces, with a new manifest, and deploys that build.
- It calls the Serverless API directly (the same calls `twilio serverless:deploy` makes). The CLI cannot add one file to a deployed Service.

**Keeping models across deploys:** a standard deploy contains only Granite. `setup.sh` notes the added models first and re-attaches their already-uploaded pieces afterwards, so nothing is uploaded twice.

**Switching:** pick the model in the playground and press Save & go live. Each Function copy deletes the old model and loads the new one, which takes about a minute on Twilio.

**To add another model to the catalog,** give it an entry in `lib/models.cjs`:
- `repo`, `file`, `revision`, `sha256`, `bytes`;
- `chunk`: prompt tokens per warm-up request (text models);
- `args`: extra llama-server flags;
- for a decision model: `kind: 'decision'` and `maxQuestions`.

Before adding one, check that:
- its license allows Twilio's use;
- a text model is a plain transformer. A hybrid or Mamba model cannot reuse the cached prompt.
- it answers the presets well in `npm run llm:local`.

The models tried and ruled out, with the measurements, are in [research/model-selection.md](../../research/model-selection.md).

## Decision models ("System 1")

A decision model writes no text. It reads the message once per question and answers with a probability for every
option. It can't answer outside the options you gave it, and it says how sure it is.

```
bash services/llm/model.sh add laya-multilingual   # or julia-1
```

**One-time step for a Service deployed before decision models existed:** re-run `bash services/llm/setup.sh` first.
It deploys the new `/v1/systemone` Function and keeps the models already added.

**In the playground:**
- Open System 1 and choose a decision model. The initial preset is "Support router".
- **Questions** replace the system prompt, output fields and examples. Each question is one of:
  - **pick one**, with 2–8 options. A short description per option helps the model.
  - **yes / no**.
  - **score**, with 2–5 levels, lowest first.
- **The reply template** uses the answers: `{team}` is the chosen option, a yes/no question gives `yes` or `no`, and a
  score gives its most likely level.
- **Decisions** shows every option with its probability. The log keeps the top three per question.
- To switch back, open Generative LLM and choose **Save & go live**.

**SMS and calls** work as with any setup: the answers fill the reply template.

**The API, `POST /v1/systemone`** (the format of llama.cpp and TypeSafe):
- **Without `questions`:** uses the live setup's questions.
- **With `questions`:** your own, as `{ id: { type: choice | noul | score, instructions, criteria } }`, within the
  model's question limit.
- `state` (the message) is at most 300 characters.

```
curl https://<domain>/v1/systemone \
  -H "Authorization: Bearer $TWILIO_LLM_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"state": "I was charged twice, please refund me"}'
```

The response has `answers`: per question the `choice`, `probabilities` and `confidence` (`noul`: the probability of
yes; `score`: the expected level). `/v1/chat/completions` answers 400 while a decision model is live, and
`/v1/systemone` answers 400 while a text model is live.

**Limits:**
- **Each question re-reads the whole message,** so a setup asks at most 2 questions with Laya multilingual and 4 with
  Julia-1, to fit a 7 s turn.
- **Parallel Function copies** could answer many questions in the time of one. That isn't built; see
  [research/twilio-runtime.md](../../research/twilio-runtime.md#parallel-function-copies-fan-out).
- **Laya multilingual is a community GGUF conversion** of Convai's `laya-multilingual` (Apache-2.0), pinned by revision
  and SHA-256 like the other models.

## Limits (measured)

**Time:**
- A Function call has 10 s, and a turn gets 7 s of it.
- On Twilio's CPU, Granite reads about 30 prompt tokens/s and writes about 6–7 tokens/s.
- JSON replies take 1–5 s.
- **Text replies are capped at 40 tokens (about 30 words).** A text reply that runs out of time or hits the cap ends at its last full sentence, and the playground and log mark it "cut short".

**Cold start:**
- Each Function copy needs 19–46 s of warm-up steps, depending on the model (table above):
  - download the model in parts of at most 100 MB (about 6 s each);
  - join the parts;
  - start llama-server (Qwen takes about 9 s to load, over two calls);
  - read the setup.
- A step that fails, such as a slow first read, is simply retried on the next call.
- Copies are recycled after about 10 idle minutes.
- While a copy loads:
  - SMS uses a redirect loop.
  - Callers hear "Warming up", and what they said is answered once it's ready.
  - The playground shows "Loading" with progress.

**Memory:** about 512 MB per Function. Granite uses about 305 MB for llama-server plus about 80 MB for Node (measured 2026-10-29).

**Calls:**
- They use Twilio's phone-call speech model (enhanced).
- After the caller speaks, they hear a short acknowledgment, then the reply 2–5 s later. Twilio plays TwiML in order, so the pause cannot overlap the acknowledgment.

**Playground edits:** unsaved edits are not cached on Twilio, so the first Run of an edit reads the setup over a request or two ("Reading your edits").

## Files

- `lib/llm.cjs`: presets, setup validation, grammars, grounding, reply templates, cut-short text, and one turn.
- `lib/app.cjs`: everything requests share:
  - the setup in Sync;
  - warm-up;
  - turns and logging;
  - edited-prompt reading;
  - the OpenAI-compatible endpoint.
- `lib/models.cjs`: the model catalog.
- `lib/entry.cjs`: what the Functions use. It is bundled into `functions/llm.private.js`.
- `functions/`: thin Function handlers.
- `assets/`: the playground.
- `local.cjs`: the local runner.
- `model.cjs` and `model.sh`: fetch, add, remove and list models.
- `build.sh`, `setup.sh`, `teardown.sh`: build, deploy and remove.
- Shared runtime in `runtime/twilio/`:
  - `engine.cjs` runs llama-server in resumable steps and switches models;
  - `loader.cjs` fetches the pieces;
  - `sync.cjs` is the Sync client;
  - `bundle.cjs` packs the code.

## Tests

`npm test` runs these files (no model or Twilio needed):

| File | What it checks |
|---|---|
| `tests/llm-core.test.cjs` | Grammars, templates, grounding, validation, and the text cap and cut-short |
| `tests/llm-app.test.cjs` | Readiness, model switching, logging without caller details, the API, chunked prompt reading, and playground edits |
| `tests/llm-functions.test.cjs` | The SMS, voice, API and playground handlers with Twilio stand-ins, including that the API key never reaches the page |
| `tests/llm-model-deploy.test.cjs` | `model.sh` add, remove and keep-on-redeploy against a fake Serverless API |
| `tests/twilio-engine.test.cjs` | Engine steps and model switching |
| `tests/llm-decide.test.cjs` | Decide setups: validation, model kinds and question limits, answers and the template, the log, `/v1/systemone` |

**Checked on Twilio:**
- the deploy, and redeploys keeping added models;
- `model.sh add` for the three extra text models;
- warm-up from cold and turns for all four text models (table above);
- the playground;
- JSON and text turns, including the text timeouts that led to the 40-token cap.

**Not yet checked on Twilio:**
- SMS and calls end to end, including the cold-start loops.
- The Decide add-on in this Service: `model.sh add` for the decision models, Decide setups, and `/v1/systemone`. The
  decision models themselves were measured in a separate test Service (the table above, from `research/twilio-bench`).
