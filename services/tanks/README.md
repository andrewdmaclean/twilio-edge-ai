# Tiny Tanks on Twilio

Text a move to the game number; the big screen (a public asset of this Service) shows it live.

- `/sms` (Twilio-signed webhook): the command adapter reads the text; the rules apply it.
- `/twill`: TWILL's turn, called by the display while the board says TWILL is thinking. Resumable, so each call
  stays under 10 s (guided decoding with a time budget).
- `/warm`: model warm-up, one step per call (download, start, cache prompts), driven by the display.
- `/sync-token`: Sync access token for the display.

One llama-server (llama.cpp b11976) runs Granite-4.0-350M with the command and TWILL LoRA adapters chosen per
request; each job has its own prompt-cache slot. Turns are published as timelines (Sync List) plus the board
(Sync Document `tanks-main`). Logic: `lib/hosted.cjs`, reusing `scripts/` (same prompts, rules and turn code as
the local preview), bundled by `bundle.cjs` because Function files get hashed names.

Setup and deploy: `bash services/tanks/setup.sh` (creates a Sync Service, an API key and the Service; points the
number's SMS at `/sms`). Known limits: one shared room; TWILL moves only while a display is open; the Sync
Service has no ACLs yet, so display tokens can also write.
