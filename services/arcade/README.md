# Phone Arcade on Twilio (Tiny Tanks + The Incredible Machine)

Call the game number and say a move; the big screen (a public asset of this Service) shows it live. Calls control
whichever game the big screen shows.

- `/voice`, `/voice-move` (Twilio-signed webhooks): speech in with `<Gather>`; the command adapter reads it.
- `/twill`: TWILL's turn, called by the display while the board says TWILL is thinking.
- `/design`: one designer try for the next machine level, called by the display while the board says designing.
  Accepted only if the simulator verifies it and it matches the campaign request; after 5 tries, a labelled
  generator level.
- `/warm`: model warm-up, one step per call (download, start, cache each job's prompt), driven by the display.
- `/select`: the display switched games. `/sync-token`: Sync access token for the display.

One llama-server (llama.cpp b11976) runs Granite-4.0-350M with the command, TWILL and designer LoRA adapters
chosen per request; each job has its own prompt-cache slot. Guided decoding (`scripts/guided-decode.cjs`) has code
type grammar-forced text, and a time budget with exact resume keeps every call under 10 s. Logic:
`lib/hosted.cjs`, reusing `scripts/` (same prompts, rules and turn code as the local preview), bundled by
`bundle.cjs` because Function files get hashed names. `functions/sms.protected.js` is kept but not deployed.

Setup and deploy: `bash services/arcade/setup.sh`. Known limits: one shared room per game; TWILL and the designer
run only while a display is open; the Sync Service has no ACLs yet, so display tokens can also write.
