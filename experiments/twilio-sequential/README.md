# Needle → LFM in one Twilio Function invocation

This isolated experiment runs Needle in a short-lived Node child, waits for it to exit,
then starts native llama.cpp with LFM2.5-350M Q4_K_M. Both execute locally in the same
Function container. Child exit releases Needle allocations; no inference request goes
to another service. Only model assets are downloaded, from Twilio helper Services.

The existing LFM-only `probe` environment is preserved. This experiment uses `seq` in
Service `ZS451542c98490318e4c97c74971c9ca01`; endpoint:
`https://twilio-nlc-lfm-2601d6-3837-seq.twil.io/llm`.
Requests require PROBE_KEY in the POST body. Never include it in logs or URLs.

## Status

Initial Needle-only tests timed out at the 6.5-second worker deadline. Instrumentation
shows native library binding and weight loading finish in ~0.52 s, but `needle_init`
(tool setup) does not finish before the deadline. No combined inference success has
been established by those runs. Summed process RSS sampled every 100 ms reached
~293–327 MiB during Needle. Cgroup memory counters are inaccessible, so these are
neither guaranteed peaks nor evidence of the exact memory limit.

Single-CPU affinity did not resolve the timeout. Compact schemas also timed out in `needle_init`, despite retaining only short
descriptions (four tank tools, five machine tools). In the final cloud run weights
loaded in 0.497 s, the worker was killed at 6.5 s, and sampled combined RSS peaked
at 320.3 MiB. The same compact tank schema returned fire(45,70) locally in 0.26 s.
Neither single-CPU affinity nor schema shortening resolved the Linux initialization
problem. The combined LFM stage was therefore not executed. This does not prove
Needle hangs forever; the test bounds it at 6.5 s, leaving time for the second model. Results are appended to
`docs/benchmarks/twilio-sequential.jsonl`.

## Reproduce the staged experiment

`prepare.py` copies runtime assets and the key from the existing LFM-only stage at
`/private/tmp/twilio-lfm-native-probe/main`. It requires the deployed Needle asset
helper's domain in `/private/tmp/twilio-sequential-probe/needle-helper.json`, the local
Needle model, and its Linux x86_64 engine wheel. It stages locally; it does not deploy.
Needle chunks must already be hosted at that helper domain as `needle-00.bin` and
`needle-01.bin` (18,000,000-byte splits). The helper used here is
`ZS615934d5db27c5c150f1379ca825a6be`.

`measure.py` prepares cached files across bounded requests, then runs Needle alone,
two tank commands and a machine command, stopping on the first failed request. The
combined path uses a 256-token context and a maximum 12-token LFM response. Cold
preparation is separate and takes several requests; warm filesystem/container reuse
is best effort. This is not an SMS or voice integration.

Local command checks succeeded for two tank commands and `run the machine`.
`put the ramp under the bucket` failed argument grounding and remains unresolved.
The test does not establish complete game command coverage or reliable dialogue.
