// Puzzle-designer supervision. Random machines are simulated; winners become puzzles by moving the parts the
// solution needs into the bin. Every kept puzzle passes verify(): the start fails, the answer wins, each answer part
// is necessary, and the answer can be built with real place/adjust commands. Splits are by layout family.
const { createHash } = require('node:crypto');
const { simulate, X, Y } = require('../games/machine/physics');
const { format, verify, GOAL, SPARE } = require('./machine-puzzles.cjs');
const { seededRandom } = require('./seeded-random.cjs');
const VERSION = 'designer-v5';
const hash = v => createHash('sha256').update(JSON.stringify(v)).digest('hex');
const splitFor = family => { const n = parseInt(hash(family).slice(0, 8), 16) % 10; return n === 8 ? 'validation' : n === 9 ? 'test' : 'train'; };
const SYSTEM = 'You design puzzles for The Incredible Machine. Goal: ' + GOAL + ' Grid x 0-20 (right), y 0-12 (down). '
  + 'Ramps slope down to the right, fans blow right, trampolines bounce the ball up, the bucket catches from above. '
  + 'Write the starting board (fixed parts, exactly one ball and one bucket), the bin of available parts, and your solution: '
  + 'where bin parts go to win. The starting board must fail; the solution must win and use every solution part. '
  + 'Reply in exactly this format:\nfixed: part x y, part x y\nbin: part, part\nsolution: part x y';
const request = (level, difficulty, answer, spares) => `Campaign puzzle ${level}, ${difficulty}. Solution parts: ${answer.join(', ')}. Spare bin parts: ${spares}.`;
function prompt(level, difficulty, answer, spares) {
  return [{ role: 'system', content: SYSTEM }, { role: 'user', content: request(level, difficulty, answer, spares) }];
}
const DIFFICULTY = { easy: { answer: 1, spares: [0, 1], decoys: [0, 0] }, medium: { answer: [1, 2], spares: [1, 1], decoys: [0, 1] }, hard: { answer: 2, spares: [1, 2], decoys: [1, 2] } };
// Grow a chain: each new part goes on the ball's current path, so every part has a chance to matter.
function pathCells(parts, falling = true) {
  const frames = simulate(parts).frames, cells = [];
  for (let i = 1; i < frames.length; i++) {
    const a = frames[i - 1].bodies[0], b = frames[i].bodies[0];
    if (falling && !(b.y > a.y)) continue;
    cells.push({ x: (b.x - 55) / 39, y: (b.y - 18) / 27 });
  }
  return cells;
}
function chainMachine(ball, kinds, r) {
  const int = (a, b) => a + Math.floor(r() * (b - a + 1)), active = [];
  for (const part of kinds) {
    const path = pathCells([ball, ...active]).filter(c => c.y >= 1 && c.y <= 11 && c.x >= 0 && c.x <= 20);
    if (!path.length) return null;
    const c = path[int(Math.floor(path.length / 3), path.length - 1)];
    const cell = part === 'fan' ? { x: Math.round(c.x) - int(1, 3), y: Math.round(c.y) + int(-1, 1) }
      : { x: Math.round(c.x) + (part === 'ramp' ? int(0, 1) : 0), y: Math.round(c.y) + int(1, 2) };
    if (cell.x < 0 || cell.x > 20 || cell.y < 1 || cell.y > 12) return null;
    active.push({ part, ...cell });
  }
  return active;
}
// Simulate without a bucket, then put the bucket where the ball is falling through a cell centre.
function bucketOnPath(parts, r) {
  const run = simulate(parts), spots = [];
  for (let i = 1; i < run.frames.length; i++) {
    const a = run.frames[i - 1].bodies[0], b = run.frames[i].bodies[0];
    if (!(b.y > a.y)) continue;
    for (let y = 6; y <= 12; y++) {
      const lip = Y(y) - 20 - 14; // ball bottom meets the bucket lip
      if (a.y > lip || b.y < lip) continue;
      const x = a.x + (b.x - a.x) * (lip - a.y) / (b.y - a.y), gx = Math.round((x - 55) / 39);
      if (gx >= 0 && gx <= 20 && Math.abs(X(gx) - x) <= 9) spots.push({ part: 'bucket', x: gx, y });
    }
  }
  return spots.length ? spots[Math.floor(r() * spots.length)] : null;
}
function generate({ count = 4000, seed = 5, maxTries = count * 400, stats = {}, difficulty: only } = {}) {
  const tally = k => { stats[k] = (stats[k] || 0) + 1; };
  const r = seededRandom('puzzles:' + seed), int = (a, b) => a + Math.floor(r() * (b - a + 1)), pick = xs => xs[int(0, xs.length - 1)];
  const rows = [], seen = new Set(), want = only ? { easy: 0, medium: 0, hard: 0, [only]: count } : { easy: count * .35, medium: count * .35, hard: count * .3 }, have = { easy: 0, medium: 0, hard: 0 };
  for (let tries = 0; rows.length < count && tries < maxTries; tries++) {
    const difficulty = ['easy', 'medium', 'hard'].filter(d => have[d] < want[d]).sort(() => r() - .5)[0];
    if (!difficulty) break;
    const ball = { part: 'ball', x: int(0, 8), y: int(0, 4) }, kinds = ['ramp', 'ramp', 'ramp', 'trampoline', 'fan'];
    // Two-part answers need two different kinds on the path, so seed those machines with a mixed pair.
    const seedKinds = difficulty === 'easy' ? [] : [['ramp', 'fan'], ['ramp', 'trampoline'], ['fan', 'trampoline'], ['ramp', 'ramp']][int(0, 3)];
    const chosen = [...seedKinds, ...Array.from({ length: int(seedKinds.length ? 0 : 1, 2) }, () => pick(kinds))].sort(() => r() - .5);
    // Mostly chained machines; some fully random ones keep layouts varied.
    const active = r() < .8 ? chainMachine(ball, chosen, r) : chosen.map(part => ({ part, x: int(0, 20), y: int(1, 12) }));
    if (!active) continue;
    const bucket = bucketOnPath([ball, ...active], r);
    if (!bucket) continue;
    const parts = [ball, bucket, ...active];
    if (new Set(parts.map(p => p.x + ',' + p.y)).size < parts.length || !simulate(parts).won || simulate([ball, bucket]).won) continue;
    tally('winningMachines');
    const spec = DIFFICULTY[difficulty], size = Array.isArray(spec.answer) ? int(...spec.answer) : spec.answer;
    // Answer parts must each be needed: removing one alone breaks the machine. Names stay distinct.
    const needed = active.map((p, i) => i).filter(i => !simulate(parts.filter(q => q !== active[i])).won).sort(() => r() - .5), answerIdx = [];
    for (const i of needed) if (answerIdx.length < size && !answerIdx.some(j => active[j].part === active[i].part)) answerIdx.push(i);
    if (answerIdx.length < size) { tally('noDistinctAnswer:' + difficulty); continue; }
    const solution = answerIdx.map(i => active[i]), rest = active.filter((_, i) => !answerIdx.includes(i));
    const decoys = [];
    for (let k = int(...spec.decoys); k > 0; k--) decoys.push({ part: pick(['candle', 'balloon', 'scissors']), x: int(0, 20), y: int(0, 12) });
    const fixed = [ball, ...rest, ...decoys, bucket].sort(() => r() - .5);
    const bin = [...solution.map(p => p.part), ...Array.from({ length: int(...spec.spares) }, () => pick(SPARE))].sort(() => r() - .5);
    const puzzle = { goal: GOAL, fixed, bin, solution };
    const key = format(puzzle);
    if (seen.has(key)) continue;
    const check = verify(puzzle, { requireEveryPart: true });
    if (!check.valid) { tally(difficulty + ':' + check.reason); continue; }
    seen.add(key);
    // Family: coarse geometry + part kinds, so near-identical layouts never straddle splits.
    const family = 'layout:' + hash([Math.floor((bucket.x - ball.x) / 4), Math.floor((bucket.y - ball.y) / 3), active.map(p => p.part).sort(),
      solution.map(p => [p.part, Math.floor((p.x - ball.x) / 4), Math.floor((p.y - ball.y) / 3)]).sort()]).slice(0, 16);
    const level = { easy: int(1, 10), medium: int(11, 25), hard: int(26, 50) }[difficulty], spares = bin.length - solution.length;
    const answer = solution.map(p => p.part).sort();
    rows.push({ version: VERSION, task: 'puzzle-v5', family, split: splitFor(family), difficulty, level, puzzle, witness: check.witness,
      verified: { initialWon: false, solutionWon: true, everyPartNecessary: true, commandSteps: check.steps },
      messages: [...prompt(level, difficulty, answer, spares), { role: 'assistant', content: key }] });
    have[difficulty]++;
  }
  return rows;
}
module.exports = { generate, prompt, request, SYSTEM, VERSION, DIFFICULTY, splitFor };
