# Twilio Edge AI

Run small language models inside Twilio Functions with llama.cpp. One model handles SMS, phone calls and API requests without an external AI service.

## Try it locally

On an Apple Silicon Mac with Node.js 22.18+ (24 recommended), run these commands from the repo root. Julia-1 is optional for the text demo.

```sh
bash scripts/fetch-llama-macos.sh
node services/llm/model.cjs fetch granite-4.0-350m
node services/llm/model.cjs fetch julia-1
npm run llm:local
```

| Playground | Try it |
|---|---|
| [Generative LLM](http://localhost:3002/playground.html#key=local) | Choose **Run** to extract a caller’s name, topic and preferred time from a callback request. |
| [System 1](http://localhost:3002/systemone.html#key=local) | Choose **Save & go live**, then **Classify** to route a support message by team and urgency. |

Opening a page leaves the active model unchanged. **Save & go live** switches it for the whole service. Local changes stay on your Mac.

## Develop and deploy

- [Service guide](services/llm/README.md) covers the playground, APIs, phone setup and teardown.
- [Runtime](runtime/twilio/) loads model weights from protected assets and splits cold starts across multiple Function calls.
- [Research](research/README.md) covers model selection, benchmarks and Twilio’s runtime limits.

Run `npm test` without a model, credentials or a Twilio account.

## License

MIT, see [LICENSE](LICENSE). That covers this repo's code. What it downloads keeps its own license:
- **llama.cpp:** MIT.
- **The models:** Apache-2.0 (`services/llm/lib/models.cjs`).
- **The Twilio Sync SDK:** BSD-3-Clause.
- **`libgomp`:** GPLv3 with the GCC Runtime Library Exception.

None of these are checked in. The deployed Service carries their notices in `third-party-licenses.txt`.
