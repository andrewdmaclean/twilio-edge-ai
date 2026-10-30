# Twilio LLM games

Two browser games use Twilio Functions for SMS/voice interaction and on-device-sized language models for game actions and character dialogue. The current experiments focus on **Tiny Tanks** and **The Incredible Machine**.

## Current direction

LFM2.5-350M Q4_K_M running under native llama.cpp has been demonstrated inside a Twilio Function by itself. A local 20-prompt tool-call bake-off scored LFM 16/20 and Needle 11/20 exact calls. LFM was slower, and both models made safety-relevant mistakes, so game code must validate every action. LFM tool calling has not yet been measured inside Twilio.

Needle followed by LFM in one Function invocation is not working: Needle's native Linux tool initialization exceeded the test deadline. Keep that as a failed experiment, not the active model path.

The playable local preview uses Granite-4.0-350M for real model commands and opponent actions. The earlier Twilio LFM result is a separate deployment experiment. An aligned command LoRA has now been trained with MLX and tested locally: reserved-phrasing command accuracy improved from 37% to 80% under matched compact prompts. The default preview remains base-only; adapter loading is explicit. See [measured results, setup and limitations](docs/finetuning/MLX_V2_RESULTS.md), including the remaining TWILL dialogue problems, and [the agent handoff](docs/finetuning/AGENT_HANDOFF.md).

## Useful files

- [Current LoRA agent handoff](docs/finetuning/AGENT_HANDOFF.md)
- [Current model status](docs/model-selection.md)
- [Game tool-call comparison](docs/benchmarks/game-toolcalls-comparison.md)
- [Twilio LFM experiment](experiments/twilio-lfm-native/README.md)
- [Needle plus LFM experiment](experiments/twilio-sequential/README.md)
- [Original game plan](docs/plan.md), retained as design history

Run the local deterministic data builder with `python3 scripts/build-lfm-game-data.py`. See the fine-tuning guide before training. Model weights and deployment secrets are gitignored.

## Browser displays

Run `npm run ui` and open http://localhost:3001 for the phone-controlled Tiny Tanks and Incredible Machine displays. The local preview runs real model commands, animated tank duels with TWILL, and a physics machine puzzle over mock Sync. Phone service integration remains separate. See [display setup and event contracts](docs/game-display.md).
