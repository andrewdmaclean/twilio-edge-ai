# Cactus game smoke comparison — 2026-10-28

The target is inference **inside Twilio Functions**, with the model choosing Tiny Tanks moves and designing Incredible Machine puzzles. This is a local Mac smoke comparison, not a Twilio deployment or a general model ranking.

## Results

Six matched prompts cover a greeting, a shot adjustment, opponent dialogue, one small JSON object, and the two original game prompts. Two additional prompts try examples. Outputs and native-engine metrics are saved verbatim in the adjacent JSONL files.

| Measurement (first six prompts) | SmolLM2-135M CQ4 | LFM2.5-350M INT4 |
| --- | --- | --- |
| Cactus runtime | v2.2.2, experimental generic graph conversion | v1.13, official preconverted bundle and model implementation |
| Local initialization | 198 ms | 1,177 ms (later process: 279 ms) |
| Response time range | 3.53–10.45 s | 0.050–0.230 s |
| Median response time | 7.27 s | 0.174 s |
| Peak Node process RSS observed | 193 MiB | 413 MiB |
| Expanded bundle | 97,217,959 bytes, 361 files | 239,417,319 bytes, 155 files |
| Largest bundle file | 14,920,064 bytes | 71,303,264 bytes |

The speed difference includes different runtime versions and execution paths. It cannot be attributed to the model alone. All runs used macOS arm64, Node v24.22.2, separate processes for each model, no concurrent inference, temperature 0.2, top-p 0.85, per-prompt token limits of 16–40, and reset model state before each prompt. There was no fixed sampling seed. These are single samples per prompt, not latency percentiles. Initializations after the first benefited from the OS file cache; none measures a Twilio cold start.

Cloud handoff was explicitly disabled. `CACTUS_NO_CLOUD_TELE=1` disabled telemetry. The benchmark rejects any result reporting cloud handoff. Cactus's own `ram_usage_mb` is **not** total process memory: for example, LFM reported 148 MB while Node RSS was about 413 MiB. RSS here is sampled after completions plus the process high-water mark; it is not a Linux cgroup peak including file cache and every process.

## Quality observations

- Neither model produced a valid angle-and-power move on either tank prompt. With examples, LFM returned `Long`; Smol produced an explanation instead of a move.
- LFM produced a valid small object: `{"part":"ramp","hint":"Choose a ramp with a smooth surface"}`. This demonstrates structured generation, not a physically verified puzzle.
- The full Incredible Machine request failed in both models. LFM omitted JSON and changed the requested goal. Smol generated prose and invented dimensions.
- Opponent dialogue drifted in both models. With an example about a short shot, both reused “more power” after a **long** shot, which is the wrong correction.
- Some responses hit their token cap. A truncated response alone does not prove inability to finish a puzzle, and no simulator or solver was run in this comparison.

LFM has a clear local speed advantage on its supported runtime. Neither current setup is ready to provide reliable game decisions without further work. Do not interpret the Smol conversion failures as a verdict on the original unconverted model.

## Twilio compatibility findings

The tested v1.13 source requires ARM NEON directly (`cactus/kernel/kernel.h`, kernel implementation files) and hard-codes ARM compiler flags in `cactus/CMakeLists.txt`. It is not an x86_64 build ready for the Twilio deployment used in the earlier llamafile experiment. A Linux x86_64 Cactus build of this implementation has **not** been produced or tested.

The newer v2.2.2 runtime was tested against the official LFM INT4 bundle and refused to initialize it: `Not a runnable Cactus bundle (no components/manifest.json ...)`. The model archive is 208,802,942 bytes. Neither archive nor expanded weights can be placed directly in a single Twilio asset. Packaging and actual deployment limits must be checked separately; this experiment does not establish that the model fits a single Service build.

These findings rule out presenting the local speed numbers as demonstrated Twilio performance. The next Cactus deployment prerequisite is a supported Linux x86_64 model/runtime pair. If that is unavailable, choosing an ARM-supported model alone does not solve deployment.

## Provenance and reproduction

- Smol source: `HuggingFaceTB/SmolLM2-135M-Instruct`, converted locally with CQ4. Runtime source commit: `2cfcdb8568eb9192323b27fd0012a834517b4419` (v2.2.2). The source had experimental changes: CQ group size 128 → 32, and `aten.alias.default` handled as a no-op. The exact patch is saved as `cactus-conversion.patch`.
- LFM bundle: <https://huggingface.co/Cactus-Compute/LFM2.5-350M/resolve/main/weights/lfm2.5-350m-int4.zip>. Archive SHA256: `2ff2b73704c1a2507d83feaa67fde32c3d6f7f892e5eabd3583d17a9f84d2111`.
- LFM runtime source commit: `4cc8202c2401671964b857691ee84951c17355e4` (v1.13). Built in Release mode, `ENABLE_SME2=OFF`, target `cactus_ffi`, two build jobs. No engine source patches were needed.
- Official support and benchmarks: <https://docs.cactuscompute.com/v1.13/> and <https://docs.cactuscompute.com/v1.13/blog/lfm2.5_350m/>. Vendor ARM benchmarks do not establish Twilio x86 performance.

Run each model separately, substituting the path to its matching shared library:

```sh
node scripts/bench-cactus-games.cjs hf/smol-135M-cactus-cq4 "$SMOL_CACTUS_LIB" /tmp/smol-cactus-results.jsonl
node scripts/bench-cactus-games.cjs hf/lfm-350M-cactus-int4 "$LFM_CACTUS_LIB" /tmp/lfm-cactus-results.jsonl
```

Output files are appended to; use a new result filename for each run. `BENCH_CASES` accepts comma-separated case IDs to run a subset. No Twilio Services were created or modified for this comparison.
