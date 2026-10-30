# Phone Arcade on Twilio (Tiny Tanks + The Incredible Machine)

Call the game number and say a move; the big screen (a public asset of this Service) shows it live, with a
"You said → AI understood" panel. Calls control whichever game the big screen shows.

**The AI's one job is understanding the player.** Granite-4.0-350M with the command LoRA turns speech (via
Twilio `<Gather input="speech">`) into a game command. TWILL is a rule-based bot (`games/tanks/twill.js`) and
machine levels come from the simulator-verified generator, so a whole turn runs in one Function call.

- `/arcade` (the number's webhook): "Press 1 for Tiny Tanks, 2 for The Incredible Machine", then the call moves to
  `/tanks` or `/machine` (greeting + speech `<Gather>`), whose moves go to `/move-tanks` or `/move-machine`.
  The keypad choice is written to Sync (`arcade` document), so every big screen switches to that game at once.
- `/warm`: model warm-up, one step per call (download, start, cache each game's prompt), driven by the display.
- `/sync-token`: Sync access token for the display.

One llama-server (llama.cpp b11976) runs inside the Function with one prompt-cache slot per game. Guided
decoding (`scripts/guided-decode.cjs`) has code type grammar-forced text, so the model only spends a pass on
real choices. Logic: `lib/hosted.cjs`, reusing `scripts/` (same prompts, rules and turn code as the local
preview), bundled by `bundle.cjs` because Function files get hashed names. `functions/sms.protected.js` is kept
but not deployed.

Setup and deploy: `bash services/arcade/setup.sh`. Known limits: one shared room per game; the Sync Service has
no ACLs yet, so display tokens can also write.
