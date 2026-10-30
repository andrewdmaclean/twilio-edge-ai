# LFM2.5-350M vs Needle 3 on game tool calls

Run locally on 2026-10-28 with the same 20 messages and full tool descriptions (10 per game). Both received the same compact game system instruction and corresponding tool schemas. Needle used its official native C engine; LFM used the llama.cpp/llamafile OpenAI-compatible chat endpoint with `tool_choice: auto`. We counted an item correct only when the selected tool and every argument exactly matched the expected result, including expected no-call cases. No retries or examples were used.

| Model | Tiny Tanks | Incredible Machine | Total |
|---|---:|---:|---:|
| LFM2.5-350M Q4_K_M | 9/10 | 7/10 | **16/20** |
| Needle 3 | 8/10 | 3/10 | **11/20** |

Needle was faster: roughly 65–255 ms per request on this Mac. LFM took about 3.6–4.3 s for Tanks and 4.1–5.8 s for the Machine prompts. These timings are local, not Twilio timings. The LFM prompts were long (roughly 450 tokens for Tanks and 500–580 for Machine) because of its chat template and tool definitions, so its prefill dominates.

LFM’s errors were consequential: it swapped the placed part and anchor in “place the ramp under the bucket,” omitted the tool call for “rotate the gear clockwise,” and paraphrased “lower slightly” as “slightly lower.” Both models invented a missing power value for “fire at angle 45.” Needle also declined all six Machine placement/connection/adjustment commands and mistook a general puzzle question for `run`.

This is a small, single-pass smoke evaluation, not a broad ranking. It does show that on these initial game examples, LFM selected the intended tool more often, while Needle’s speed advantage is substantial. We have not yet tested LFM inside the Twilio Function using tool schemas, and the benchmark does not establish that its roughly 4-second local prefill fits Twilio’s 10-second invocation under Twilio CPU limits. Calls must be validated against the actual game state before execution.

Raw records: `game-toolcalls-lfm-needle.jsonl`.

Reproduce with the local LFM model/runtime and native Needle engine available:

```sh
./hf/runtime/llamafile-0.10.6-thin -m hf/liquid350-gguf/LFM2.5-350M-Q4_K_M.gguf --server --host 127.0.0.1 --port 8092 -t 1 -c 1024 -np 1 -ngl 0
GAME=tanks RESULTS=/tmp/tanks.jsonl node scripts/bench-game-toolcalls.cjs
GAME=machine RESULTS=/tmp/machine.jsonl node scripts/bench-game-toolcalls.cjs
```
