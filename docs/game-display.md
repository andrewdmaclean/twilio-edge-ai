# Phone Arcade display

Run `npm run ui`, then open http://localhost:3001. The dependency-free server serves only the public UI files, never model weights, repository files, or credentials. Set `UI_PORT` to change its port. The existing `npm start` Twilio workflow is unchanged.

The phone-connected browser is a spectator display. The game tabs and instructions are navigation. A local-only developer preview adds a text command box when no phone number or live transport is configured. Both scenes are marked **Preview** until an authoritative snapshot arrives. The local preview server provides a model command endpoint and simplified preview action execution. SMS, voice, real Twilio Sync, and deployed room services are not implemented. Local gameplay includes deterministic simulation and real model-driven opponent turns.

The managed model defaults to the original Granite GGUF without an adapter. The experimental command adapter is enabled with `PREVIEW_LORA=hf/game-training-v2.1/commands.gguf` together with `PREVIEW_COMMAND_PROMPT=phone-arcade-v2`. Use a separate `UI_PORT` to compare it with the base preview. `/api/preview` reports the actual managed base/adapter hashes and loading status; externally managed servers have unknown adapter identity unless explicitly reported. See [MLX results and current limitations](finetuning/MLX_V2_RESULTS.md) before enabling it, particularly the Pip dialogue regression.

## Connect a phone game service

Set public `phoneNumber`, `roomCode`, and optionally `eventsUrl` in `assets/ui/config.js`, or call `window.PhoneArcade.configure({ phoneNumber, roomCode })` from a session bootstrap. Defaults intentionally contain no phone number or room. Use international numbers with a leading `+`. Room codes are assigned by the service; selecting another game tab only changes the viewed board, not the phone session.

A service can deliver JSON events through a same-origin Server-Sent Events endpoint configured with `eventsUrl`, or a Twilio Sync bridge can call `window.PhoneArcade.receive(event)`. For Sync, subscribe to the room's document and stream in your authenticated bootstrap, feed document snapshots into `receive`, feed move receipts as activity events, and call `setConnection(true/false)` with the transport's actual status. Sync tokens must come from an authenticated server; do not put credentials in public configuration. The SSE endpoint must enforce session access and emit a current snapshot when connecting or reconnecting. For SSE, use standard `data: <JSON>\n\n` messages. The display automatically reconnects through EventSource.

`receive` returns false for invalid or unrecognized events. Coordinates are rendering coordinates, not authoritative simulation units. The service maps its game state to this display contract. Snapshots replace a game's entire state; inactive games retain their latest state and the latest eight receipt messages. Activity messages should represent actual phone/service receipts. The backend owns rules, outcomes and command parsing.

### Tiny Tanks snapshot

```js
window.PhoneArcade.receive({
  type: 'snapshot',
  state: {
    game: 'tanks', status: 'your turn', round: 1, wind: 3,
    title: 'Your turn.', detail: 'Text an angle and power to fire.',
    players: [
      { name: 'YOU', health: 100, x: 170, y: 262, angle: 45 },
      { name: 'OPPONENT', health: 70, x: 725, y: 243, angle: 45 }
    ],
    // Optional actual shot path from the service, in the 900 × 400 SVG viewBox.
    trajectory: [[170, 231], [300, 120], [450, 150], [600, 265]]
  }
});
```

Two players are required. Health is 0–100, angle 0–90, x 30–870, y 70–380, wind −100–100, and round is a positive integer. Tank x/y positions describe the tank body in the SVG; map authoritative terrain coordinates before publishing. The hillside artwork is a backdrop; this version does not render terrain deformation. Shot paths display actual event coordinates without simulating damage or turns.

### Incredible Machine snapshot

```js
window.PhoneArcade.receive({
  type: 'snapshot',
  state: {
    game: 'machine', status: 'building', level: 1, fixedCount: 3,
    title: 'Ramp placed.', detail: 'Say “run the machine” when you are ready.',
    goal: 'Get the ball into the bucket.',
    parts: [
      { part: 'ball', x: 3, y: 2 },
      { part: 'ramp', x: 5, y: 4 },
      { part: 'bucket', x: 17, y: 10 }
    ],
    bin: ['trampoline', 'fan']
  }
});
```

Parts use the existing 20 × 12 puzzle grid and the eight names in `games/shared/grammars.js`. Send updated snapshots to display a running machine's positions or completion state. The UI does not run a local machine simulator.

`fixedCount` identifies the locked prefix of `parts`; later entries are movable. Inventory rendering, command context and action execution all use this count. Legacy snapshots without it retain the authored puzzle's three-part fallback. Variable generated layouts are not installed in the running preview; they still need a verified loading lifecycle.

### Phone action feedback

```js
window.PhoneArcade.receive({
  type: 'activity', game: 'tanks',
  text: 'Angle 45, power 70: landed 20 px short.', label: 'SHOT RESOLVED'
});
```

Titles, goals, feedback and activity text have a 200-character limit. Status has a 30-character limit, player names 24, and activity labels 35. Text is escaped before SVG/HTML rendering. See `assets/ui/state.js` for complete validation.

## Verification

`npm test` includes the display contract, rejected malformed data, event rendering, text escaping, game-scoped activity, and safe phone configuration. Fonts use Google Fonts when available with system fallbacks. Responsive CSS supports desktop displays and narrow screens, keyboard navigation, a native instructions dialog, and reduced motion.

## Local model command preview

Run `npm run ui` and scroll to **Try a command against the model**. Type a command and press **Send to model**. This is a developer preview of phone input, not an alternate controller for a connected phone session. It is hidden when a phone number, live SSE transport, connected real Sync transport, or non-preview game snapshot is present. The local mock Sync connection keeps preview input available. The API is provided only by the loopback local server, not by public Twilio assets.

The first request starts the existing local `hf/runtime/llamafile-0.10.6-thin` runtime and loads `hf/shortlist/granite-4.0-350m-Q4_K_M.gguf`. Those are the installed weights; this preview does not claim to use the absent LFM weights. No weights are downloaded. Override `PREVIEW_MODEL` and `LLAMAFILE` for another installed model/runtime, or use `LLAMA_URL` for an existing llama.cpp endpoint supporting `/apply-template` and `/completion`. External servers are labeled as configured models rather than guessed by filename.

The actual model receives `games/shared/tools.js` tool definitions. Its generation is constrained by `toolCallGrammar`, parsed, checked by `games/shared/commands.js`, then passed to the preview action executor. The UI exposes the raw output, parsed call, validation, outcome, model label, and elapsed time. There is no keyword-routing or fake-model fallback. Missing values are nullable, numeric types/ranges are checked strictly, and numeric arguments absent from the normalized input are rejected. These checks do not prove the model understood intent correctly; use the trace to inspect its decisions.

- Tanks: `fire`, `move`, and `new_match`. Shots and moves animate, impacts resolve health, terrain craters deform the battlefield, and tanks settle onto the updated surface. A shot or move ends your turn; Pip chooses a fire or move action and a reply through the actual model, animates that action, and returns control to you. Round numbers count completed turns. A rematch resets health, terrain, and opponent history.
- Machine: `place`, `adjust`, and `remove` update the board and inventory. An existing movable part can be repositioned with `place` relative to an anchor; `adjust` nudges it in a direction, with an optional distance defaulting to one grid cell. Fixed puzzle parts remain locked. Initial puzzle parts are fixed. `run` executes deterministic physics and publishes animated keyframes, followed by the actual bucket goal result. Place “the ramp below the ball”, then “run the machine” for a working solution. Editing resets the simulation to construction positions.

Preview state belongs to a shared local room held in server memory. The default room is `local-preview`; add `?room=demo` to select another room. Reloading reconnects to the same state. Idle rooms expire after one hour, and restarting the server clears them. One inference is accepted at a time. The server limits input size, checks the local Host and browser Origin, and rejects malformed requests. Stop the server to unload its managed model process. The existing phone event contract remains separate from this debug API.

Live smoke checks confirmed Granite generated `fire(angle=45,power=70)` and `place(part=fan,relation=below,anchor=ball)` and both updated the preview state. Unit tests also cover numeric type rejection, board bounds, reset, fixed/available parts, and simulated puzzle outcomes.

## Mock Sync live updates

The local preview server mocks the **behavior** of Sync Documents and Streams using room state in memory and Server-Sent Events. This is not the Twilio Sync SDK, and it does not contact Twilio or require account credentials. The model and tool-call pipeline remain real.

Open http://localhost:3001/?room=demo in two tabs. Submit a preview command in one; both receive the same snapshot and move receipt. Different room names isolate state. The badge explicitly reads **Mock Sync**. Game tabs choose which board to view within the room.

The command response supplies the submitter's model traces, final state for debugging, and confirmation; the browser does not apply that state directly. Board state and activity are applied exclusively from `/api/preview/events?room=demo`. On connect or reconnect, the stream sends a bootstrap of both latest game documents and up to 16 recent activity records; the UI replaces its activity history to prevent duplicate receipts. Subsequent publications deliver snapshots and activity events to every subscriber in order. A heartbeat keeps idle streams open and disconnected subscribers are removed. EventSource handles reconnection.

This models shared live updates and reconnect recovery, not Twilio authentication, distributed storage, revisions/conflict handling, latency, or delivery guarantees. The future real Sync bridge can feed the same validated `PhoneArcade.receive` event contract. The mock transport closes when the display moves into a phone-connected mode.

## Gameplay and animation

`games/tanks/match.js` resolves match physics using the integration constants in `games/tanks/physics.js`. The older `shoot()` crossing-height benchmark is unchanged; match physics additionally starts at the muzzle, detects terrain/tank collisions with substeps, and handles blast damage, self damage, craters, and tank height. Direct hits deal 35 damage. Nearby ground impacts deal up to 30 damage, falling to zero at 65px blast distance. A match ends when a tank reaches zero health.

Pip is a real model opponent. The model receives visible target distance/direction/height, wind, health, incoming shot results, its last shot, and its last six actions. It chooses fire (angle/power) or move (direction/distance) itself and writes its own short pre-action reply. No shot search, optimal candidates, predicted misses, or precomputed winning shots are supplied. Grammar enforces valid action JSON and legal ranges. It excludes exact angle/power pairs that already caused zero damage at unchanged tank positions and wind; moving or a changed target position makes those shots available again. This guard uses observed results only, never a simulated shot search. Prompt examples demonstrate repositioning and correcting an overshoot without prescribing a schedule of actions. The Granite model and weights are unchanged. The selected call is validated again before firing. The raw opponent JSON and action call appear in the preview trace, and the generated reply appears beside Pip on every display. If generation fails or returns an invalid plan, no replacement opponent shot is fabricated; the UI reports the error and restores the player's turn.

`games/machine/physics.js` runs a fixed 60 Hz simulation: gravity, rolling on one-way ramp surfaces, ball collisions, rightward fan airflow, trampoline restitution, bucket capture, floating balloons, contact with scissors/flames, and candle extinguishing. The current puzzle goal is the first ball entering a bucket from above. The initial setup intentionally fails without added parts. A ramp below the ball produces a known, tested solution through the fixed ramp. This is one authored puzzle, not an endless generated campaign, and there are no ropes/pulleys or alternate goal types yet.

`play-turn.cjs` publishes authoritative parsing, movement, flight, impact, opponent thinking/reply, machine running, and finished states. Input is locked across displays during those phases. Physics runs on the server; browsers only interpolate the provided paths/keyframes with `assets/ui/playback.js`. Health changes on impact, not when the command is entered. Animations include projectile flight, explosion bursts, tank movement, moving machine bodies, fan rotation, and lit/popped part state. Reduced-motion preferences show the final physical pose without playing the animation.

Snapshots retain a validated `motion` object with `id`, `kind`, `startedAt` (server epoch ms), `duration`, and either a shot/move `path` or machine `frames`. Reconnecting mid-animation resumes at elapsed time; reconnecting later shows the final pose rather than replaying the shot. Current mock Sync runs on the same local clock as the display. A remote real Sync bridge will need server/client clock-offset handling for precise shared timing.

Run `node scripts/check-preview-sync.cjs` with the UI server running for the live integration check. It sends real model commands, observes a full tank exchange with a generated reply on two subscribers, solves and animates the machine puzzle, and verifies room isolation plus reconnect state. `npm test` covers deterministic physics, failed and successful machine runs, turn order, late-join interpolation, win termination, and model failure recovery without loading weights. Browser-based visual review was unavailable in this tool session.

## Board-aware puzzle controls

The machine screen lists **fixed board parts**, **placed movable parts**, and **available bin parts** separately. Board entries show their column/row, and the lists update from the same authoritative snapshots as the scene. These lists are display-only; commands still go through the phone-style preview text input and the actual model.

The command model receives the current goal, fixed/placed parts with positions, available parts, and last simulation result. Supported examples:

- “Put the fan below the ball” — place it from the bin.
- “Move the fan left” — nudge a placed fan one cell.
- “Move the fan down 2 cells” — move by an explicit distance (1–6 cells).
- “Put the fan right of the bucket” — reposition that same fan, without consuming another part.
- “Remove the fan” — return it to the bin.

If direction is missing, the model can ask which direction. A nudge without an explicit distance uses the declared one-cell default; other numeric arguments must still be present in the player's command. Optional argument types/ranges are validated as strictly as required arguments. Fixed parts, occupied target cells, and positions outside the board are rejected. Editing after a run resets playback to construction positions before the next simulation. The current puzzle remains authored; these changes do not claim model-generated puzzle layouts.

Run `node scripts/check-machine-controls.cjs` for the live model placement/movement/removal check, and `node scripts/check-opponent-behavior.cjs` for the real-model movement, firing, and miss-correction smoke check.
