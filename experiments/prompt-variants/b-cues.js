// B. Cue words: each tool's description says when to use it, in the words players actually use.
const { PARTS, RELATIONS } = require('../../games/shared/grammars.js');

const fn = (name, description, properties = {}) => ({
  type: 'function', function: { name, description, parameters: { type: 'object', properties, required: Object.keys(properties) } },
});
const int = (minimum, maximum) => ({ type: 'integer', minimum, maximum });
const oneOf = (values) => ({ type: 'string', enum: values });

const ASK = fn('ask_player', 'Use when the player clearly wants fire, move or place but left out a value, '
  + 'e.g. "fire with power 27" (no angle), "go right" (no distance), "place the gear" (no location).', { question: { type: 'string' } });
const NOT_A_COMMAND = fn('not_a_command', 'Use for chat and waiting: "hi", "lol", "nice shot", "wait", "hold on", "not yet", "never mind", questions.');

const TOOLS = {
  'tanks-commands': [
    fn('fire', 'Use when the message has an angle (degrees) AND a power, or two numbers: "angle 45 power 70", "shoot 30 80", '
      + '"70 power at 45 degrees". Angle is the number with "angle" or "degrees".', { angle: int(0, 90), power: int(0, 100) }),
    fn('move', 'Use ONLY when the message says move, drive, roll, back up or shift AND left or right AND a distance: "move left 20".',
      { direction: oneOf(['left', 'right']), distance: int(0, 100) }),
    fn('new_match', 'Use for "rematch", "new match", "play again", "start over", "new game".'),
    ASK,
    NOT_A_COMMAND,
  ],
  'machine-commands': [
    fn('place', 'Use when the message says put, place, add or drop a part somewhere: "put the ball above the ramp". '
      + 'on / on top of / over = above; under / beneath = below.', { part: oneOf(PARTS), relation: oneOf(RELATIONS), anchor: oneOf(PARTS) }),
    fn('remove', 'Use for remove, take out, delete, get rid of, "no fan".', { part: oneOf(PARTS) }),
    fn('run', 'Use for run, go, start, test, try it, press play, "let\'s see it".'),
    ASK,
    NOT_A_COMMAND,
  ],
};

const SYSTEM = {
  'tanks-commands': 'Turn the Tiny Tanks player message into exactly one tool call. Use only numbers the player said.',
  'machine-commands': 'Turn the Incredible Machine player message into exactly one tool call. Use only parts the player said.',
};

module.exports = { TOOLS, SYSTEM, passTools: true };
