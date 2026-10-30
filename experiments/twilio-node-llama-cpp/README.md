# Shelved node-llama-cpp experiment

On 2026-10-28 the user chose to return to the native llama.cpp harness previously verified with Falcon. Active LFM work is in `../twilio-lfm-native`.

The local Mac node-llama-cpp 3.22.2 test loaded the official LFM2.5-350M Q4_K_M model and generated all four test replies, including schema-constrained JSON. The tank output kept power at 60 despite the request to increase it: valid structure does not establish correct gameplay. The published Mac binary uses the Metal backend; model GPU layers were set to zero. This was not a Linux/Twilio memory measurement.

Direct npm dependency deployment on Twilio failed without a detailed platform error. The optional Linux GPU packages are large, but the cause of that build failure was not established. A CPU-only runtime archive then deployed as private assets. Its invocation reached the custom package loader but failed on missing release metadata in the trimmed package. The packer was corrected to retain metadata, but that corrected archive was not retested on Twilio before the user switched back to direct llama.cpp.

Therefore, this experiment does **not** establish that node-llama-cpp is incompatible with Twilio, nor that it successfully loaded its native binding there. No model asset helpers were deployed for this experiment. The single temporary test Service was reused by the native LFM experiment.

Local results: `../../docs/benchmarks/node-llama-cpp-lfm350-local.jsonl`.
