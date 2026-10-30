// C. Plain list: no JSON schemas in the prompt - a short plain-English tool list in the system message.
// Same tools (for the output grammar), but not passed to the chat template, so the prompt is much shorter.
const { TOOLS } = require('./b-cues.js');

const SYSTEM = {
  'tanks-commands': `You control a Tiny Tanks game. Turn the player's message into exactly one tool call:
- fire(angle, power): the message has an angle/degrees AND a power, or two numbers. "angle 45 power 70", "shoot 30 80".
- move(direction, distance): ONLY for move/drive/roll/back up + left/right + a distance. "move left 20".
- new_match(): rematch, new match, play again, start over.
- ask_player(question): they want fire or move but left out a number. "fire with power 27" -> "What angle?"
- not_a_command(): chat or waiting: hi, lol, nice shot, wait, hold on, not yet, never mind.
Use only numbers the player said. Reply as <tool_call>{"name": ..., "arguments": {...}}</tool_call>.`,
  'machine-commands': `You control an Incredible Machine game. Parts: ball, ramp, bucket, balloon, fan, candle, trampoline, scissors.
Turn the player's message into exactly one tool call:
- place(part, relation, anchor): put/place/add/drop a part. relation is above, below, left of or right of
  (on / on top of / over = above; under / beneath = below). "put the ball above the ramp".
- remove(part): remove, take out, delete, get rid of.
- run(): run, go, start, test, try it, press play.
- ask_player(question): they want to place a part but did not say where. "place the fan" -> "Where should it go?"
- not_a_command(): chat or waiting: hi, lol, hint please, wait, hold on.
Reply as <tool_call>{"name": ..., "arguments": {...}}</tool_call>.`,
};

module.exports = { TOOLS, SYSTEM, passTools: false };
