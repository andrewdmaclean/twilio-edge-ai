// Player-command tools for both games, in OpenAI/llama.cpp `tools` form. llama-server --jinja renders them into
// Granite's own <tools> system prompt (the format IBM trained it on). Every reply is a tool call: ask_player when a
// required value is missing or out of range, not_a_command for chat, greetings and "wait".
const { PARTS, RELATIONS } = require('./grammars.js');

const fn = (name, description, properties = {}, required = Object.keys(properties)) => ({
  type: 'function',
  function: { name, description, parameters: { type: 'object', properties, required } },
});
const int = (description, minimum, maximum) => ({ type: 'integer', description, minimum, maximum });
const str = (description, extra = {}) => ({ type: 'string', description, ...extra });

const ASK = fn('ask_player', 'Ask the player for a required value they did not give, or that is out of range.', {
  question: str('Short question, e.g. "What power?"'),
});
const NOT_A_COMMAND = fn('not_a_command', 'The message is chat, a greeting, a question, or says to wait. Do nothing.');

const TANKS = [
  fn('fire', 'Fire the cannon, when the player gave both angle and power.', {
    angle: int('Degrees above horizontal', 0, 90), power: int('Shot power', 0, 100),
  }),
  fn('move', 'Drive the tank left or right, when the player gave a distance.', {
    direction: str('Which way', { enum: ['left', 'right'] }), distance: int('Pixels', 0, 100),
  }),
  fn('adjust_shot', 'Fire again, changing the last shot by an amount. Vague sizes: a smidge 2, a bit 5, a lot 15; 0 = unchanged.', {
    angle_change: int('Degrees to add (negative = lower)', -45, 45), power_change: int('Power to add (negative = softer)', -50, 50),
  }),
  fn('repeat_shot', 'Fire the last shot again, unchanged.'),
  fn('reverse_move', 'Undo the last move: drive back the same distance the other way.'),
  fn('new_match', 'Start a new match.'),
  ASK,
  NOT_A_COMMAND,
];

// "...and run it": the change, then a run, from one sentence.
const THEN_RUN = { type: 'boolean', description: 'Also run the machine right after this change' };
const MACHINE = [
  fn('place', 'Place an available part, or reposition an already placed movable part, relative to another part.', {
    part: str('Part to place', { enum: PARTS }), relation: str('Where', { enum: RELATIONS }), anchor: str('Other part', { enum: PARTS }),
    then_run: THEN_RUN,
  }, ['part', 'relation', 'anchor']),
  fn('adjust', 'Move an already placed part left, right, up or down. Distance is optional and defaults to one grid cell.', {
    part: str('Placed part to move', { enum: PARTS }),
    direction: str('Which way to move', { enum: ['left', 'right', 'up', 'down'] }),
    distance: int('Grid cells to move; default 1 when unspecified', 1, 6),
    then_run: THEN_RUN,
  }, ['part', 'direction']),
  fn('remove', 'Take a part out.', { part: str('Part', { enum: PARTS }), then_run: THEN_RUN }, ['part']),
  fn('undo', 'Undo the last change to the board.'),
  fn('run', 'Start the machine.'),
  ASK,
  NOT_A_COMMAND,
];

const SYSTEM = {
  'tanks-commands': 'You turn a Tiny Tanks player message into exactly one tool call. Use only values the player said.',
  'machine-commands': 'You turn an Incredible Machine player message into exactly one tool call. Use only values the player said.',
};

module.exports = { TOOLS: { 'tanks-commands': TANKS, 'machine-commands': MACHINE }, SYSTEM };
