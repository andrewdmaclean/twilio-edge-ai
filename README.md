# Twilio LLM

Running a small language model **inside a Twilio Function**, with no outside AI service:
- native llama.cpp runs in the Function;
- the weights are protected assets;
- every call finishes under the 10-second limit.

## twilio-llm: the showcase

[`services/llm/`](services/llm/README.md) puts IBM Granite 4.0 350M (or one of three other small text models, or one
of two decision models) behind:
- **SMS and phone calls** to a Twilio number;
- an **OpenAI-compatible API** (`/v1/chat/completions`), or for decision models a decisions API (`/v1/systemone`);
- two **playground pages** for [Generative LLM](http://localhost:3002/playground.html#key=local) and [System 1](http://localhost:3002/systemone.html#key=local), with a shared live log. The links open the local demo after startup.

On your Mac:

```
bash scripts/fetch-llama-macos.sh
node services/llm/model.cjs fetch granite-4.0-350m
npm run llm:local          # http://localhost:3002/playground.html#key=local
```

On Twilio:

```
bash services/llm/setup.sh                  # deploy with Granite, connect the number
bash services/llm/model.sh add qwen2.5-0.5b # add one more model
bash services/llm/teardown.sh               # remove everything
```

[services/llm/README.md](services/llm/README.md) has how it works, what each command creates, the models, the
measured limits, and what has and hasn't been checked on Twilio.

## How the repo is laid out

**The code** (what runs, and what `npm test` covers):
- `services/llm/`: the demo: Functions, the app, the playground, and its setup, model and teardown scripts.
- `runtime/twilio/`: the in-Function runtime.
  - `engine.cjs` starts llama-server from `/tmp` in resumable steps, pre-caches prompts and switches models.
  - `loader.cjs` fetches model pieces and the llama.cpp bundle from protected assets.
  - `bundle.cjs` packs code into one Function file.
  - `sync.cjs` is a dependency-free Sync REST client and token signer.
- `scripts/`: the llama.cpp bundles (`build-llamacpp-bundle.sh`, `fetch-llama-macos.sh`) and grammar-guided decoding
  (`guided-decode.cjs`).
  - Guided decoding has code type the forced text, so structured output (JSON, tool calls) costs one model pass per
    real choice: 2–9 passes instead of 16–34 tokens on Twilio's CPU.
  - It has a time budget and exact resume across calls.
- `tests/`: tests of the code above. No model or Twilio account is needed.

**How we got here:** [`research/`](research/README.md) has the benchmarks, the Twilio test Services, and the
findings behind the code's choices: what a Function offers, which models were tried, and why. Nothing in the code
loads anything from `research/`. It only points there for the why.

**Measured on Twilio** (512 MB, node24):
- Granite Q4_K_M in llama-server uses about 305 MB, plus about 80 MB for Node.
- It reads about 30 prompt tokens/s and writes about 6–7 tokens/s.
- Structured replies take 1–5 s with guided decoding.
- A cold Function copy needs 19–46 s of resumable warm-up calls, depending on the model.
- The biggest text model that fits is Qwen2.5 0.5B (353 MB file), with about 200 MB to spare.
- A Function gets 0.29 of one CPU core.

**Tests:** `npm test`. Credentials go in `.env` (see `.env.example`).

## License

MIT, see [LICENSE](LICENSE). That covers this repo's code. What it downloads keeps its own license:
- **llama.cpp:** MIT.
- **The models:** Apache-2.0 (`services/llm/lib/models.cjs`).
- **The Twilio Sync SDK:** BSD-3-Clause.
- **`libgomp`:** GPLv3 with the GCC Runtime Library Exception.

None of these are checked in. The deployed Service carries their notices in `third-party-licenses.txt`.
