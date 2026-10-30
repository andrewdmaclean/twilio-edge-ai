// Held-out "hard speech" cases for the v4 command adapter, written separately from the training templates and
// never trained on: synonyms for the vague sizes, context ("same again"), corrections, undo and "...and run it".
// Sizes follow the documented scale: smidge 2, bit/none 5, lot 15 (shots); bit/none 1, couple 2, few 3, lot 4 (cells).
const { previews } = require('../../assets/ui/state');
const { apply } = require('../preview-game.cjs');
const call = (name, args = {}) => ({ name, arguments: args });
const shot = (angle_change, power_change) => call('adjust_shot', { angle_change, power_change });
const TANKS = [
  ['crank the power up a notch', shot(0, 5)], ['give it a skosh more juice', shot(0, 2)], ['tons more power please', shot(0, 15)],
  ['lob it a whisker higher', shot(2, 0)], ['bring the barrel down a little', shot(-5, 0)], ['much flatter this time', shot(-15, 0)],
  ['go easier on the power, just slightly', shot(0, -5)], ['way less oomph', shot(0, -15)], ['tilt it up and hit harder', shot(5, 5)],
  ['a hair lower, same power', shot(-2, 0)], ['12 more power than that', shot(0, 12)], ['bump the angle by 8', shot(8, 0)],
  ['take 20 off the power', shot(0, -20)], ['higher!', shot(5, 0)],
  ['run that one back', call('repeat_shot')], ['exact same shot again', call('repeat_shot')], ['do it again', call('repeat_shot')],
  ['ditto', call('repeat_shot')], ['fire like last time', call('repeat_shot')],
  ['no no, wrong direction', call('reverse_move')], ['scoot back where I was', call('reverse_move')], ['undo the drive', call('reverse_move')],
  ['go the opposite way', call('reverse_move')],
  ['tweak it a bit', call('ask_player', { question: 'More angle or more power?' })], ['change it up', call('ask_player', { question: 'More angle or more power?' })],
  ['would more power help?', call('not_a_command')], ['keep everything the same for now', call('not_a_command')], ['was that the wrong way?', call('not_a_command')],
];
const run = (args) => ({ ...args, then_run: true });
const MACHINE = [
  ['slap the ramp under the ball and let her rip', call('place', run({ part: 'ramp', relation: 'below', anchor: 'ball' }))],
  ['stick the trampoline left of the bucket, then hit go', call('place', run({ part: 'trampoline', relation: 'left of', anchor: 'bucket' }))],
  ['nudge the fan over to the right and give it a whirl', call('adjust', run({ part: 'fan', direction: 'right', distance: 1 }))],
  ['shove the fan way up', call('adjust', { part: 'fan', direction: 'up', distance: 4, then_run: false })],
  ['scoot the fan a couple squares left', call('adjust', { part: 'fan', direction: 'left', distance: 2, then_run: false })],
  ['inch the fan down', call('adjust', { part: 'fan', direction: 'down', distance: 1, then_run: false })],
  ['drop the fan a few spots', call('adjust', { part: 'fan', direction: 'down', distance: 3, then_run: false })],
  ['yank the fan out and try it', call('remove', run({ part: 'fan' }))],
  ['ramp below the ball, but hold off on running', call('place', { part: 'ramp', relation: 'below', anchor: 'ball', then_run: false })],
  ['oops, take that back', call('undo')], ['never mind, put it how it was', call('undo')], ['scratch that last one', call('undo')],
  ['revert', call('undo')], ['go back a step', call('undo')],
  ['should I undo that?', call('not_a_command')], ['what happens if I run it now?', call('not_a_command')],
];
function rows() {
  const tank = structuredClone(previews.tanks);
  // Context for relative commands: a last shot (45 degrees, power 70) and a last move.
  const fired = apply(tank, call('fire', { angle: 45, power: 70 })).state;
  const tankState = { ...apply(fired, call('move', { direction: 'left', distance: 20 })).state, lastShots: fired.lastShots };
  const machineState = apply(previews.machine, call('place', { part: 'fan', relation: 'below', anchor: 'ball' })).state;
  return [...TANKS.map(([text, gold], i) => ({ game: 'tanks', state: tankState, text, gold, family: 'hard-v4:tanks:' + i })),
    ...MACHINE.map(([text, gold], i) => ({ game: 'machine', state: machineState, text, gold, family: 'hard-v4:machine:' + i }))];
}
module.exports = rows;
