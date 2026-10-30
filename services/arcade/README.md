# Phone Arcade on Twilio: Tiny Tanks and The Incredible Machine

Two separate games. **The only thing they share is the model**: one llama-server (llama.cpp b11976) in the
Function runs Granite-4.0-350M with the command adapter (`model.json`), with a prompt-cache slot per game.

| | Tiny Tanks | The Incredible Machine |
|---|---|---|
| Screen | `/tanks.html` | `/machine.html` |
| Call | `/tanks` → `/move-tanks` | `/machine` → `/move-machine` |
| Board (Sync Document) | `tanks-main` | `machine-main` |
| Turn timeline (Sync List) | `tanks-events` | `machine-events` |
| Code | `lib/tanks.cjs` (opponent: TWILL, the rule-based bot) | `lib/machine.cjs` (levels from the verified generator) |

- The number calls `/arcade`: "Press 1 for Tiny Tanks, or 2 for The Incredible Machine", then the call moves to that
  game's endpoints. `/index.html` links to both screens.
- Shared model and plumbing: `lib/core.cjs` (turn on the model, Sync timeline), `lib/engine.cjs` (llama-server),
  `/warm` (model warm-up, driven by any open screen), `/sync-token` (screen access to Sync).
- The AI's one job is understanding the player: speech (Twilio `<Gather input="speech">`) becomes a game command,
  shown on screen as "You said → AI understood". Guided decoding keeps every call under 10 s.
- `lib/arcade.cjs` is the bundle entry (`bundle.cjs`; Function files get hashed names). `functions/sms.protected.js`
  is kept but not deployed.

Setup and deploy: copy `.env.example` to `.env`, fill in the account SID and Auth Token, then
`bash services/arcade/setup.sh`. Known limits: one shared match per game; the Sync Service has no ACLs yet.
