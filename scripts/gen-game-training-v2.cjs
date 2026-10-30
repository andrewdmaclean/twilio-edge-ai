// Current gameplay supervision. Split scenario families before expanding commands/turns.
// Teachers exist only in offline data generation; the runtime still delegates every decision to the model.
const { createHash } = require('node:crypto');
const { previews } = require('../assets/ui/state');
const { buildCommandPrompt } = require('./command-prompt.cjs');
const { buildOpponentPrompt, validateOpponentPlan } = require('./opponent-prompt.cjs');
const { apply } = require('./preview-game.cjs');
const { resolveShot, resolveMove, newTerrain, terrainAt } = require('../games/tanks/match');
const { simulate } = require('../games/machine/physics');
const { VERSION, toolText } = require('./training-contract.cjs');
const oldFresh = require('./fixtures/granite-command-generalization.cjs');
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const splitFor = family => { const n = parseInt(hash(family).slice(0, 8), 16) % 10; return n === 8 ? 'validation' : n === 9 ? 'test' : 'train'; };
const call = (name, args = {}) => ({ name, arguments: args });
function command(family, state, text, gold, split = splitFor(family)) {
  const { messages } = buildCommandPrompt(state.game, text, state, { version: VERSION });
  const result = apply(state, gold);
  return { version: VERSION, task: `${state.game === 'tanks' ? 'tanks' : 'machine'}-commands`, family, split,
    state, gold, expectedApplied: result.applied, expectedDetail: result.detail,
    messages: [...messages, { role: 'assistant', content: toolText(gold) }] };
}
function machineState(n) {
  const s = structuredClone(previews.machine), x = 2 + n % 5, y = 1 + n % 3;
  s.parts = [{ part: 'ball', x, y }, { part: 'ramp', x: x + 1 + Math.floor(n / 5) % 4, y: y + 3 + Math.floor(n / 20) % 3 },
    { part: 'bucket', x: x + 6, y: y + 7 }];
  s.fixedCount = 3;
  s.bin = ['fan', 'candle', 'trampoline', 'scissors', 'balloon', 'ramp'];
  return s;
}
function commandRows() {
  const rows = [];
  for (let n = 0; n < 100; n++) {
    const state = machineState(n), origin = state.parts[0];
    const family = 'board:' + hash({ relative: state.parts.map(p => ({ part: p.part, x: p.x - origin.x, y: p.y - origin.y })), variant: n % 5 }).slice(0, 16);
    const placed = apply(state, call('place', { part: 'fan', relation: 'below', anchor: 'ball' })).state;
    const candle = structuredClone(placed); candle.parts[candle.parts.length - 1].part = 'candle'; candle.bin = ['fan', 'trampoline', 'ramp'];
    const edge = structuredClone(placed); edge.parts.at(-1).x = 0; edge.parts.at(-1).y = 0;
    const blocked = structuredClone(placed); blocked.parts.at(-1).x = origin.x - 1; blocked.parts.at(-1).y = origin.y;
    const run = simulate(placed.parts), afterRun = { ...placed, simulation: { won: run.won, reason: run.reason, elapsed: run.elapsed } };
    const removed = apply(placed, call('remove', { part: 'fan' })).state;
    const add = (s, text, name, args) => rows.push(command(family, s, text, call(name, args)));
    for (const [part, relation, anchor, phrase] of [
      ['fan', 'below', 'ball', 'Add the fan beneath the ball'],
      ['candle', 'right of', 'bucket', 'Set the candle to the right of the bucket'],
      ['balloon', 'above', 'bucket', 'Could you put the balloon over the bucket?'],
      ['trampoline', 'left of', 'bucket', 'Put a trampoline left of the bucket'],
    ]) add(state, phrase, 'place', { part, relation, anchor });
    add(placed, 'Reposition the fan to the right of the bucket', 'place', { part: 'fan', relation: 'right of', anchor: 'bucket' });
    add(placed, 'Shift the fan to the left', 'adjust', { part: 'fan', direction: 'left', distance: null });
    add(placed, 'Move it down', 'adjust', { part: 'fan', direction: 'down', distance: null });
    add(candle, 'Move it down', 'adjust', { part: 'candle', direction: 'down', distance: null });
    for (const direction of ['left', 'right', 'up', 'down']) {
      const distance = 1 + n % 6;
      add(placed, `Move the fan ${direction} ${distance} cells`, 'adjust', { part: 'fan', direction, distance });
    }
    add(state, 'Shift the fan left', 'adjust', { part: 'fan', direction: 'left', distance: null });
    add(state, 'Move the ball down', 'adjust', { part: 'ball', direction: 'down', distance: null });
    add(edge, 'Nudge the fan left', 'adjust', { part: 'fan', direction: 'left', distance: null });
    add(blocked, 'Nudge the fan right', 'adjust', { part: 'fan', direction: 'right', distance: null });
    add(placed, 'Move the fan down 7 cells', 'adjust', { part: 'fan', direction: 'down', distance: 7 });
    add(placed, 'Change the position of the fan', 'adjust', { part: 'fan', direction: null, distance: null });
    add(state, 'Move something left', 'adjust', { part: null, direction: 'left', distance: null });
    add(state, 'Add the fan', 'place', { part: 'fan', relation: null, anchor: null });
    add(state, 'Put the fan above something', 'place', { part: 'fan', relation: 'above', anchor: null });
    add(state, 'Place something below the bucket', 'place', { part: null, relation: 'below', anchor: 'bucket' });
    add(state, 'Add a piece', 'place', { part: null, relation: null, anchor: null });
    add(placed, 'Remove a part', 'remove', { part: null });
    add(placed, 'Take the fan off the board', 'remove', { part: 'fan' });
    add(state, 'Take out the fixed ball', 'remove', { part: 'ball' });
    add(removed, 'Add the fan beneath the ball again', 'place', { part: 'fan', relation: 'below', anchor: 'ball' });
    add(afterRun, 'Slide the fan right one cell', 'adjust', { part: 'fan', direction: 'right', distance: 1 });
    add(afterRun, 'Run the setup again', 'run');
    add(state, 'Start this contraption', 'run');
    add(state, 'Do something with the fan', 'ask_player', { question: 'Place or adjust the fan?' });
    for (const text of ["Don't move the fan", 'Wait before running', 'How does this puzzle work?', 'Thank you', 'Leave the fan where it is']) add(placed, text, 'not_a_command');
  }
  // Reserve generic paraphrases by split too: otherwise holdout precedence removes entire tools from training.
  const phrases = {
    train: ['Launch a shell', 'Drive my tank', 'Reset the battlefield', 'Please hold your shot', 'Tell me about the wind', 'Do something in this match', d => `Drive toward the ${d}`, 'Travel 20 pixels'],
    validation: ['Fire the cannon', 'Move my tank over', 'Another match please', "Don't shoot yet", 'What is the wind doing?', 'Perform an action for me', d => `Move ${d} a bit`, 'Move by 20'],
    test: ['Take a shot now', 'Change tank position', 'Begin a fresh match', 'Wait before firing', 'How windy is it?', 'Make my next play', d => `Head ${d} with the tank`, 'Go 20 pixels'],
  };
  for (let n = 0; n < 240; n++) {
    const family = `tank-command:${n}`, s = structuredClone(previews.tanks), angle = n * 17 % 91, power = n * 29 % 101;
    const p = phrases[splitFor(family)];
    const add = (text, name, args) => rows.push(command(family, s, text, call(name, args)));
    for (const text of [`Try angle ${angle} with power ${power}`, `Power ${power}, angle ${angle}, fire`, `Can you shoot at ${angle} degrees with ${power} power?`]) add(text, 'fire', { angle, power });
    const direction = n % 2 ? 'left' : 'right', distance = 1 + n * 7 % 100;
    add(`Drive ${distance} pixels to the ${direction}`, 'move', { direction, distance });
    add(`Use angle ${angle} for my shot`, 'fire', { angle, power: null });
    add(`Shoot using power ${power}`, 'fire', { angle: null, power });
    add(p[6](direction), 'move', { direction, distance: null });
    add(p[7], 'move', { direction: null, distance: 20 });
    add(`Angle ${91 + n % 90}, power ${power}`, 'fire', { angle: 91 + n % 90, power });
    add(p[0], 'fire', { angle: null, power: null });
    add(p[1], 'move', { direction: null, distance: null });
    add(p[2], 'new_match');
    add(p[3], 'not_a_command');
    add(p[4], 'not_a_command');
    add(p[5], 'ask_player', { question: 'Fire, move, or start a new match?' });
  }
  for (const [index, item] of oldFresh.entries()) {
    const s = item.task === 'tanks-commands' ? structuredClone(previews.tanks) : machineState(200 + index);
    rows.push(command(`reserved-phrasing:${index}`, s, item.text, item.call, 'fresh'));
  }
  const freshState = machineState(301);
  const freshPlaced = apply(freshState, call('place', { part: 'fan', relation: 'below', anchor: 'ball' })).state;
  const freshOther = structuredClone(freshPlaced); freshOther.parts.at(-1).part = 'candle';
  for (const [s, text, gold] of [
    [freshPlaced, 'Shift the fan down by three cells.', call('adjust', { part: 'fan', direction: 'down', distance: 3 })],
    [freshPlaced, 'Nudge it toward the left.', call('adjust', { part: 'fan', direction: 'left', distance: null })],
    [freshOther, 'Nudge it toward the left.', call('adjust', { part: 'candle', direction: 'left', distance: null })],
    [freshPlaced, 'Move that fan up a cell.', call('adjust', { part: 'fan', direction: 'up', distance: null })],
    [freshPlaced, 'Reposition that fan above the bucket.', call('place', { part: 'fan', relation: 'above', anchor: 'bucket' })],
    [freshPlaced, 'Please leave that fan untouched.', call('not_a_command')],
  ]) rows.push(command('reserved-adjust:' + hash([s.parts, text]), s, text, gold, 'fresh'));
  return rows;
}

function offlinePlan(state) {
  const { observation: o } = buildOpponentPrompt(state), last = o.recentActions.at(-1);
  if (o.incomingShot?.damage > 0 && last?.call.name !== 'move' && (o.movement.left >= 10 || o.movement.right >= 10)) {
    return { name: 'move', arguments: { direction: o.movement.right >= 30 ? 'right' : 'left', distance: Math.min(30, Math.max(o.movement.left, o.movement.right)) }, reply: 'Time for a change of position.' };
  }
  const shot = o.lastShot, same = shot?.shooterX === o.yourX && shot?.targetX === o.targetX;
  let angle = shot?.angle ?? 45, power = shot?.power ?? Math.round(30 + o.targetDistance * 0.07);
  let reply = 'Opening shot to find the range.';
  if (shot && same) {
    if (shot.damage > 0) reply = 'Trying that useful angle again.';
    else { power += shot.miss < 0 ? 5 : -5; reply = shot.miss < 0 ? 'A little more power this time.' : 'A little less power this time.'; }
  } else if (last?.call.name === 'move') reply = 'Testing the range from here.';
  power = Math.max(1, Math.min(100, power));
  while (o.knownFailedShots.some(s => s.angle === angle && s.power === power)) {
    power = power < 100 ? power + 1 : power - 1;
    if (o.knownFailedShots.some(s => s.angle === angle && s.power === power)) angle = (angle + 1) % 91;
  }
  return { name: 'fire', arguments: { angle, power }, reply };
}
function opponentRows() {
  const rows = [];
  for (let n = 0; n < 70; n++) {
    const family = `trajectory:${n}`, split = splitFor(family);
    let s = structuredClone(previews.tanks); s.terrain = newTerrain(); s.wind = n % 11 - 5;
    s.players[0].x = 80 + n * 13 % 220; s.players[1].x = 550 + n * 17 % 280;
    s.players.forEach(p => { p.y = terrainAt(s.terrain, p.x) - 18; });
    for (let turn = 0; turn < 8; turn++) {
      // Real incoming outcomes, including repositioning, are generated before Pip sees the state.
      if (turn % 3 === 2) s = resolveMove(s, 0, { direction: turn % 2 ? 'left' : 'right', distance: 10 + n % 30 }).state;
      else s = resolveShot(s, 0, { angle: 30 + n % 31, power: 50 + (n * 7 + turn * 3) % 45 }).state;
      if (s.winner) break;
      const gold = offlinePlan(s); if (!validateOpponentPlan(gold, s)) throw new Error('Invalid offline opponent action');
      const prompt = buildOpponentPrompt(s);
      const result = gold.name === 'fire' ? resolveShot(s, 1, gold.arguments) : resolveMove(s, 1, gold.arguments);
      rows.push({ version: VERSION, task: 'opponent-v2', family, split, state: structuredClone(s), gold,
        observedResult: gold.name === 'fire' ? result.state.lastShots[1] : { x: result.state.players[1].x },
        messages: [...prompt.messages, { role: 'assistant', content: JSON.stringify(gold) }] });
      s = result.state;
      s.opponentHistory = [...(s.opponentHistory || []), { call: { name: gold.name, arguments: gold.arguments },
        shooterX: s.players[1].x, targetX: s.players[0].x, wind: s.wind, ...(gold.name === 'fire' ? s.lastShots[1] : {}) }].slice(-6);
      if (s.winner) break;
    }
  }
  return rows;
}

function puzzleRows() {
  const rows = [], counts = { train: 0, validation: 0, test: 0 };
  for (let gap = 1; gap <= 4; gap++) for (let drop = 3; drop <= 5; drop++) for (let bucketGap = 4; bucketGap <= 8; bucketGap++) for (let bucketDrop = 6; bucketDrop <= 9; bucketDrop++) {
    const family = `layout:${gap}:${drop}:${bucketGap}:${bucketDrop}`, split = splitFor(family);
    if (counts[split] >= (split === 'train' ? 80 : 16)) continue;
    for (const x of [2, 4]) {
      const s = structuredClone(previews.machine); s.parts = [{ part: 'ball', x, y: 1 },
        { part: 'ramp', x: x + gap, y: 1 + drop }, { part: 'bucket', x: x + bucketGap, y: 1 + bucketDrop }];
      s.fixedCount = 3; s.bin = ['ramp', 'fan'];
      if (simulate(s.parts).won) continue;
      const witness = [call('place', { part: 'ramp', relation: 'below', anchor: 'ball' })];
      const solved = apply(s, witness[0]);
      if (!solved.applied || !simulate(solved.state.parts).won) continue;
      const gold = { goal: s.goal, fixed: s.parts, bin: s.bin };
      rows.push({ version: VERSION, task: 'puzzle-v2', family, split, state: s, witness, gold,
        verified: { initialWon: false, solutionWon: true },
        messages: [{ role: 'system', content: 'Design a ball-to-bucket machine puzzle. Output JSON with goal, fixed [{part,x,y}], bin. Grid x 0-20 rightwards, y 0-12 downwards. Use only ball,ramp,bucket,fan,trampoline,candle,balloon,scissors. The ball must enter a bucket from above. The initial board must fail and available parts must permit a solution.' },
          { role: 'user', content: `Design a puzzle with 3 fixed parts and 2 available parts; ball starts in column ${x}. Campaign variation ${hash(family).slice(0, 8)}.` },
          { role: 'assistant', content: JSON.stringify(gold) }] });
      counts[split]++;
    }
  }
  return rows;
}
module.exports = { commandRows, opponentRows, puzzleRows, splitFor, hash };
