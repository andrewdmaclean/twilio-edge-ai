# Swarm render (idea, to pursue 2026-11-03)

Text a scene, and about 28 Twilio Functions path-trace it **at the same time**, one tile each. A web page paints
each tile as it lands, tinted by the Function copy that drew it.

**Why:** the LLM demo shows that one Function can run almost anything. This shows what a Lambda can do that a
server can't: appear dozens of times at once for a couple of seconds, then disappear. One text briefly turns into
~28 Linux machines with 2 vCPUs each (56 cores).

**The honest pitch:** "one Function can't render this within its 10 s; 28 at once take about 2 s." So the render is
made heavy on purpose (path tracing, many samples per pixel). A simple ray trace would fit in one Function, and the
swarm would only be for show.

Nothing here is built or measured yet. Numbers below are targets or estimates unless marked.

## How it works

1. Someone texts "a red glass ball on a mirror floor at sunset".
2. `/sms` asks Granite for the scene as JSON, through the twilio-llm API (see [The scene](#the-scene)).
3. `/sms` replies with a link: `/swarm.html?scene=<scene>&sig=<hmac>`.
4. The page fires one `/tile` request per tile, all at once (about 28).
5. Each `/tile` call path-traces its rectangle and returns the pixels, plus which Function copy it ran in and how long
   it took.
6. The page paints each tile as it arrives and shows the stats:
   - **wall time**, from the first request to the last tile;
   - **total tile time**, the sum of all tiles (what one Function would have needed);
   - **copies**, the number of distinct Function copies, and how many started cold.

Nothing is stored: the scene travels in the URL, and the image only exists on the page.

**Optional extra, later:** send the picture by MMS (see [MMS](#mms-later-maybe)).

## The pieces

**`/tile` (Function):**
- Input: the scene, its signature, the tile rectangle, and the samples per pixel.
- Output: the tile's RGB bytes (base64), the copy's id, its start and end times, and whether this was the copy's first call.
- **Copy id:** a random id made when the module loads and kept in a global. It survives warm calls to the same copy
  and changes for a new one.
- **Limits:** caps the tile size and samples on the server, and rejects scenes without a valid signature (see
  [Risks](#risks)).
- Return JSON with `setBody(object)`. A JSON string with a JSON content type arrives double-encoded.

**The path tracer (`tracer.cjs`):**
- Plain JavaScript, no dependencies, written here (about 200 lines).
- **Shapes:** spheres and a floor plane.
- **Materials:** matte, metal, glass and glowing.
- **Light:** a sky that sets the time of day, plus glowing objects.
- **Random numbers:** seeded per tile, so a tile renders the same every time.

**`swarm.html` (public asset):**
- A canvas plus the stats panel.
- Keeps at most N requests in flight (see [Concurrency](#concurrency)), and retries a tile that gets a 429 after a
  short wait.

**`/sms` (Function):** gets the scene from the twilio-llm API, signs it, and replies with the link.

## The scene

Granite fills a **flat** JSON schema through the twilio-llm API: `/v1/chat/completions` with
`response_format: {type: "json_schema"}`. Flat string, number, boolean and enum properties are supported
(`services/llm/lib/llm.cjs:117`).

The layout is fixed in code; Granite only fills slots, so it makes about 8 choices:

| Field | Choices |
|---|---|
| `left`, `center`, `right` | `none`, or a color: `red`, `orange`, `yellow`, `green`, `blue`, `purple`, `white`, `black` |
| `left_material`, `center_material`, `right_material` | `matte`, `metal`, `glass`, `glowing` |
| `floor` | `matte`, `mirror`, `checker` |
| `sky` | `day`, `sunset`, `night` |

**Timing:** JSON replies take 1–5 s on Twilio (measured, services/llm/README.md). twilio-llm has to be warm first,
because Granite's warm-up from cold is 29 s.

## Limits that shape the design

### Concurrency

Twilio runs **at most 30 Functions at once per account**. Calls over that get HTTP 429
([error 86008](https://static1.twilio.com/docs/api/errors/86008)). Twilio Support can raise it.

- The limit covers the whole account. A twilio-llm SMS, call or warm-up running at the same moment uses slots too.
- So plan on about 28 tiles, or fewer, and size N from the probe.
- The page doing the fan-out, instead of a coordinator Function, saves one slot and avoids a coordinator's own 10 s limit.

### Time

- 10 s per Function call.
- **Targets:** under 1.5 s per tile warm, about 2–3 s for the whole picture warm, and under 6 s cold.

### Sizing the render

Measure the tracer on the Mac and multiply by ~2.4: one Twilio CPU thread is about 2.4× slower than an M-series
Mac (measured, [research/twilio-runtime.md](../twilio-runtime.md)).

Pick a resolution and samples per pixel so that:
- the whole picture would take **one** Function 30 s or more;
- one tile out of ~28 takes 1.5 s or less.

### MMS (later, maybe)

- Twilio checks a media URL with both HEAD and GET
  ([error 63019](https://www.twilio.com/docs/api/errors/63019)). A Function can't tell the two apart, so each check
  could start a full render, and two overlapping renders would hit the 30 limit.
- No documented timeout for that fetch.
- 5 MB cap on media, and carriers often recompress images.
- That's why the page is the main output.

## Risks

- **Twilio may queue parallel calls instead of running them side by side.** That would kill the idea, so it's the
  first thing to test.
- **Cold starts:** 28 new copies starting at once. Unknown how long that takes.
- **Abuse:** `/tile` is free compute on a public URL. Anyone hammering it uses up the account's 30 slots, which
  would also stall twilio-llm's texts and calls. That's why `/sms` signs each scene with an HMAC and `/tile` rejects
  unsigned scenes, on top of the server-side caps.
- **Cost:** one picture is about 29 Function calls (28 tiles + `/sms`), plus the twilio-llm call.

## Plan for tomorrow

0. **Probe (ask before deploying):** one temporary public Service with `/whoami`. Each call burns about 2 s of CPU,
   then returns its copy id and start and end times. Fire 28 calls at once, then 35.
   - **Go** if 28 calls finish in about 2 s plus cold start, in about 28 distinct copies, and 35 calls give some 429s.
   - **No-go** if the wall time is closer to 28 × 2 s, meaning the calls were queued.
   - Delete the Service right after.
   - **Partly answered (2026-11-03):** 4 and 8 calls at once ran on as many copies, in about the time of one
     ([Parallel Function copies](../twilio-runtime.md#parallel-function-copies-fan-out)). Copies differ in speed
     (the same work took 1.9–6.3 s), so the slowest tile sets the picture's time. 28 at once is still untested.
1. **Tracer on the Mac:** write `tracer.cjs`, then measure it and pick the resolution and samples per pixel
   ([Sizing the render](#sizing-the-render)).
2. **`/tile` + `swarm.html`:** run them locally first, then deploy and measure warm and cold.
3. **Scene:** the flat schema against 20 test texts through the twilio-llm API. Check that the scenes make sense and
   how long they take.
4. **`/sms`:** sign the scene and reply with the link.
5. **Optional:** MMS.

## Decisions to make

- **Which number?** twilio-llm owns the current number's SMS webhook. Use a second number, or have twilio-llm hand
  some texts over?
- **Its own Service:** an add-on with its own deploy command, never part of `services/llm/setup.sh`.

## Planned files

The plan and the probe are research; the add-on is code, in its own Service (see the repo README's layout).

```
research/swarm-render/
  README.md
  probe/functions/whoami.js
services/swarm-render/
  tracer.cjs
  functions/tile.js
  functions/sms.js
  assets/swarm.html
```
