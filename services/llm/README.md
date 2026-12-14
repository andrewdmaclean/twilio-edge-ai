# Twilio Edge AI service

[Start locally](../../README.md#try-it-locally) or [deploy to Twilio](#deploy-to-twilio). Run commands from the repo root.

## Playground

| Page | Preset | Model output |
|---|---|---|
| [Generative LLM](http://localhost:3002/playground.html#key=local) | Callback request, Lead capture or Blank | JSON fields or text |
| [System 1](http://localhost:3002/systemone.html#key=local) | Support router | Probabilities for each option |

**Model configuration** controls inference. For example, the callback preset pairs “Can you call me about a refund?” with this expected output.

```json
{"name": null, "topic": "a refund", "time": null}
```

These **few-shot examples** go into the prompt before every new message. **Chat** offers separate messages to try. The prompt, fields and examples share a budget of about 800 tokens.

**Twilio configuration** controls the call greeting and reply. Templates insert fields or decision answers with `{name}`. Use `{name:title}` for capitalization, `{name?there}` for a fallback and `[ {name}]` to omit an empty section. Text mode sends the generated reply directly.

**Run** and **Classify** try edits on the active model. Each page keeps its draft in the current browser tab. **Save & go live** replaces the shared setup, including the model used by SMS, calls and the API.

On Twilio, Sync stores the setup in `config` and logs inputs, outputs, replies and timing in `turns` for 24 hours. Locally, the setup and log reset on restart.

## API

Use `Authorization: Bearer <token>`. Locally the base URL is `http://localhost:3002/v1` and the token is `local`. **Get code** provides curl, Python and Node examples.

| Endpoint | Behavior |
|---|---|
| `GET /v1/models` | Lists installed models. |
| `POST /v1/chat/completions` | Uses the live text setup unless you supply a system message. Supports flat JSON schemas. Streaming and tools are unsupported. |
| `POST /v1/systemone` | Answers the live questions or a supplied set of questions. Requires a decision model. |

The inactive inference endpoint returns HTTP 400. During warm-up, retry HTTP 503 responses after the interval in `Retry-After`.

## Deploy to Twilio

Install the Twilio CLI and Serverless plugin. Set `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` and `LLM_PHONE_NUMBER` in `.env` (see [example](../../.env.example)).

**Setup changes the number’s SMS and voice webhooks.** It saves the previous URLs for teardown and creates a Serverless Service, Sync Service and signing key.

```sh
bash scripts/build-llamacpp-bundle.sh
bash services/llm/setup.sh
```

Setup prints both playground links. Keep them private because they contain the playground key. Use the printed export command to load `TWILIO_LLM_API_KEY` from `.deploy/llm/.env`. To rotate it, remove the `API_TOKEN` line and rerun setup.

Granite ships with the service. Rerunning setup preserves added models. For older deployments, rerun setup before adding System 1.

```sh
bash services/llm/model.sh list
bash services/llm/model.sh add julia-1
```

Remove Julia-1 with `bash services/llm/model.sh remove julia-1`.

To restore the original webhooks and delete the service, Sync data, signing key and local deployment folder, run `bash services/llm/teardown.sh`.

## Models

[The catalog](lib/models.cjs) pins each download by revision and SHA-256. See [model selection](../../research/model-selection.md) for the comparison.

| id | Model | File | Notes |
|---|---|---|---|
| `granite-4.0-350m` | IBM Granite 4.0 350M, Q4_K_M | 237 MB | Default. Ships with every deploy. |
| `smollm2-135m` | Hugging Face SmolLM2 135M, Q4_K_M | 105 MB | Smallest and fastest. Weaker answers. |
| `smollm2-360m` | Hugging Face SmolLM2 360M, Q4_K_M | 271 MB | The weakest; its answers vary between runs. |
| `qwen2.5-0.5b` | Qwen2.5 0.5B Instruct, Q4_0 | 353 MB | The biggest a Function runs here. Best answers. |
| `laya-multilingual` | Convai Laya multilingual, Q8_0 | 357 MB | Decision model. More accurate. Up to 2 questions. |
| `julia-1` | Supersonic Labs Julia-1, Q8_0 | 168 MB | Decision model. About 3× faster, less accurate. Up to 4 questions. |

Text benchmarks used the original Superhero preset on Twilio (2026-11-02). The accuracy scores apply only to those four messages.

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

## Decision models (System 1)

Each question reads the message again. Laya supports two questions per turn and Julia-1 supports four. The playground offers pick one, yes/no and score questions.

Send up to 300 characters in `state`. Omit `questions` to use the saved setup, or supply a map of question IDs to `type` (`choice`, `noul` or `score`), `instructions` and applicable `criteria`.

```sh
curl "https://<domain>/v1/systemone" \
  -H "Authorization: Bearer $TWILIO_LLM_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"state": "I was charged twice, please refund me"}'
```

## Runtime limits

A 512 MB Function has 10 seconds per invocation. The app budgets 7 seconds for inference and caps free text at 40 tokens. Guided decoding supplies fixed JSON syntax so the model only chooses values.

Cold starts take 19–46 seconds across multiple requests. [The runtime](../../runtime/twilio/engine.cjs) downloads model parts, starts llama-server and caches text prompts. SMS redirects and voice prompts keep requests moving during warm-up.

## Verification

`npm test` covers prompt construction, guided decoding, page behavior, API and webhook handlers, model deployment and warm-up. Run `node --test tests/llm-playground.test.cjs` for the page logic alone. These checks use simulated controls and services.

The text models were measured on Twilio. Decision benchmarks used a separate test service. The split playground, callback preset, integrated System 1 deployment and end-to-end SMS and voice flows still need live verification.
