// Candidate training/inference prompt: short system text, Granite's native JSON call output.
// No few-shot examples or full tool schemas are needed after adaptation. Not a production default.
const { TOOLS } = require('../../games/shared/tools.js');

const SYSTEM = {
  'tanks-commands': 'Tiny Tanks. Return one <tool_call> JSON object with name and arguments. '
    + 'Tools: fire(angle,power), move(direction,distance), new_match(), ask_player(question), not_a_command(). '
    + 'Copy stated values. Use null for each missing value. Copy out-of-range numbers; the game validates them. '
    + 'Conversation, waiting and negated actions: not_a_command. Requests phrased as questions can be commands.',
  'machine-commands': 'Incredible Machine. Return one <tool_call> JSON object with name and arguments. '
    + 'Tools: place(part,relation,anchor), remove(part), run(), ask_player(question), not_a_command(). '
    + 'Parts: ball,ramp,bucket,balloon,fan,candle,trampoline,scissors. Relations: above,below,left of,right of. '
    + 'Copy stated values. Use null for each missing value. Conversation, waiting and negated actions: not_a_command. '
    + 'Requests phrased as questions can be commands.',
};

module.exports = { TOOLS, SYSTEM, passTools: false };
