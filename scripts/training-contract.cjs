// Versioned local training contract. Intent always comes from the model; code validates/executes calls.
const { TOOLS } = require('../games/shared/tools');
const { normalize } = require('../games/shared/commands');
const { previews } = require('../assets/ui/state');
const VERSION = 'phone-arcade-v2';
const toolText = call => `<tool_call>\n${JSON.stringify(call).replace(/":/g, '": ').replace(/,"/g, ', "')}\n</tool_call>`;
function boardContext(state) {
  const count = state.fixedCount ?? previews.machine.parts.length;
  return { goal: state.goal, fixed: state.parts.slice(0, count), placed: state.parts.slice(count),
    available: state.bin, lastRun: state.simulation || null };
}
const SYSTEM = {
  tanks: 'Tiny Tanks. Return exactly one <tool_call> JSON object with name and arguments. '
    + 'Tools: fire(angle,power), move(direction:left|right,distance), new_match(), ask_player(question), not_a_command(). '
    + 'Copy stated values, including out-of-range numbers. Each missing required value is null. '
    + 'Chat, waiting and negated actions use not_a_command. Requests phrased as questions can be commands.',
  machine: 'Incredible Machine. Return exactly one <tool_call> JSON object with name and arguments. '
    + 'Tools: place(part,relation,anchor), adjust(part,direction,distance), remove(part), run(), ask_player(question), not_a_command(). '
    + 'Parts: ball,ramp,bucket,balloon,fan,candle,trampoline,scissors. Relations: above,below,left of,right of. '
    + 'adjust directions: left,right,up,down; distance defaults to 1 when absent, range 1-6. '
    + 'place can reposition movable parts. Use the board for it/that part. Copy values; missing required values are null. '
    + 'Code enforces fixed parts, inventory and board bounds. Chat, waiting and negated actions use not_a_command. '
    + 'Only run when requested. Questions requesting actions are commands.',
};
// v3 adds relative shots, repeat/reverse/undo, vague sizes and "...and run it" (then_run).
const VERSION3 = 'phone-arcade-v3';
const SYSTEM3 = {
  tanks: 'Tiny Tanks. Return exactly one <tool_call> JSON object with name and arguments. '
    + 'Tools: fire(angle,power), adjust_shot(angle_change,power_change), repeat_shot(), move(direction:left|right,distance), reverse_move(), new_match(), ask_player(question), not_a_command(). '
    + 'Copy stated values, including out-of-range numbers. Each missing required value is null. '
    + 'adjust_shot changes the last shot: higher/steeper/up raise the angle, lower/flatter lower it; more/harder raise the power, less/softer lower it. '
    + 'Sizes: a smidge or a touch 2, a bit, a little or no size given 5, a lot or way 15; unchanged 0. Unclear which to change: ask_player. '
    + 'Same again or repeat: repeat_shot. The other way, go back or undo a move: reverse_move. '
    + 'Chat, waiting and negated actions use not_a_command. Requests phrased as questions can be commands.',
  machine: 'Incredible Machine. Return exactly one <tool_call> JSON object with name and arguments. '
    + 'Tools: place(part,relation,anchor,then_run), adjust(part,direction,distance,then_run), remove(part,then_run), undo(), run(), ask_player(question), not_a_command(). '
    + 'Parts: ball,ramp,bucket,balloon,fan,candle,trampoline,scissors. Relations: above,below,left of,right of. '
    + 'adjust directions: left,right,up,down; distance 1-6; sizes: a bit or no size given 1, a couple 2, a few 3, a lot 4. '
    + 'then_run is true only when the same message also asks to run or try the machine. undo reverts the last change. '
    + 'place can reposition movable parts. Use the board for it/that part. Copy values; missing required values are null. '
    + 'Code enforces fixed parts, inventory and board bounds. Chat, waiting and negated actions use not_a_command. '
    + 'Only run when requested. Questions requesting actions are commands.',
};
// v4: v3 without vague cell sizes for the Machine (they leaked into plain placements); an adjust with no
// distance stays null (1 cell), as in v2.
const VERSION4 = 'phone-arcade-v4';
const SYSTEM4 = { tanks: SYSTEM3.tanks,
  machine: SYSTEM3.machine.replace("adjust directions: left,right,up,down; distance 1-6; sizes: a bit or no size given 1, a couple 2, a few 3, a lot 4. ",
    'adjust directions: left,right,up,down; distance 1-6, null when no number is given. ') };
if (SYSTEM4.machine === SYSTEM3.machine) throw new Error('SYSTEM4 machine prompt did not change');
function compactCommandPrompt(game, text, state, version = VERSION) {
  if (!SYSTEM[game]) throw new Error('Unknown command game');
  const system = version === VERSION4 ? SYSTEM4 : version === VERSION3 ? SYSTEM3 : SYSTEM;
  const task = game === 'tanks' ? 'tanks-commands' : 'machine-commands';
  const board = game === 'machine' && state ? boardContext(state) : undefined;
  return { version, tools: TOOLS[task], board, passTools: false,
    messages: [{ role: 'system', content: system[game] },
      ...(board ? [{ role: 'system', content: 'Current authoritative board: ' + JSON.stringify(board) }] : []),
      { role: 'user', content: normalize(text) }] };
}
function finalCompletion(row) {
  const messages = row.messages;
  if (!Array.isArray(messages) || messages.length < 2 || messages.at(-1).role !== 'assistant') throw new Error('Final assistant completion required');
  if (!messages.slice(0, -1).some(m => m.role === 'user')) throw new Error('Player input required');
  return { input: messages.slice(0, -1), target: messages.at(-1).content };
}
module.exports = { VERSION, VERSION3, VERSION4, SYSTEM, SYSTEM3, SYSTEM4, toolText, boardContext, compactCommandPrompt, finalCompletion };
