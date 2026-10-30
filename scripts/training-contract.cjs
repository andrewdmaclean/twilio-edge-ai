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
function compactCommandPrompt(game, text, state) {
  if (!SYSTEM[game]) throw new Error('Unknown command game');
  const task = game === 'tanks' ? 'tanks-commands' : 'machine-commands';
  const board = game === 'machine' && state ? boardContext(state) : undefined;
  return { version: VERSION, tools: TOOLS[task], board, passTools: false,
    messages: [{ role: 'system', content: SYSTEM[game] },
      ...(board ? [{ role: 'system', content: 'Current authoritative board: ' + JSON.stringify(board) }] : []),
      { role: 'user', content: normalize(text) }] };
}
function finalCompletion(row) {
  const messages = row.messages;
  if (!Array.isArray(messages) || messages.length < 2 || messages.at(-1).role !== 'assistant') throw new Error('Final assistant completion required');
  if (!messages.slice(0, -1).some(m => m.role === 'user')) throw new Error('Player input required');
  return { input: messages.slice(0, -1), target: messages.at(-1).content };
}
module.exports = { VERSION, SYSTEM, toolText, boardContext, compactCommandPrompt, finalCompletion };
