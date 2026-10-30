// Puzzle format, parsing and verification for the LLM puzzle designer (ball-to-bucket goal only).
// The designer writes the puzzle AND its answer; code accepts it only if the starting board fails, the answer
// wins, and every answer part can be built with real place/adjust commands from the bin.
//
//   fixed: ball 3 2, ramp 5 6, bucket 9 10
//   bin: ramp, fan
//   solution: ramp 3 4
const { previews, PARTS, validateSnapshot } = require('../assets/ui/state');
const { simulate } = require('../games/machine/physics');
const { apply } = require('./preview-game.cjs');
const GOAL = previews.machine.goal;
const SPARE = ['ramp', 'trampoline', 'fan', 'balloon', 'candle', 'scissors'];
// Same landing offsets as place() in preview-game.cjs.
const LAND = { above: [0, -2], below: [0, 2], 'left of': [-3, 0], 'right of': [3, 0] };

function format({ fixed, bin, solution }) {
  const cell = p => `${p.part} ${p.x} ${p.y}`;
  return `fixed: ${fixed.map(cell).join(', ')}\nbin: ${bin.join(', ')}\nsolution: ${solution.map(cell).join(', ')}`;
}
function parse(text) {
  const m = String(text).trim().match(/^fixed: (.+)\nbin: (.+)\nsolution: (.+)$/);
  if (!m) return null;
  const cells = s => s.split(', ').map(c => {
    const p = c.match(/^([a-z]+) (\d{1,2}) (\d{1,2})$/);
    return p ? { part: p[1], x: Number(p[2]), y: Number(p[3]) } : null;
  });
  const fixed = cells(m[1]), solution = cells(m[3]), bin = m[2].split(', ');
  if ([...fixed, ...solution].some(c => !c)) return null;
  return { goal: GOAL, fixed, bin, solution };
}
const inBoard = p => PARTS.includes(p.part) && Number.isInteger(p.x) && Number.isInteger(p.y) && p.x >= 0 && p.x <= 20 && p.y >= 0 && p.y <= 12;
function puzzleState(puzzle) {
  const s = { ...structuredClone(previews.machine), parts: structuredClone(puzzle.fixed), fixedCount: puzzle.fixed.length, bin: [...puzzle.bin], goal: GOAL };
  return validateSnapshot(s) ? s : null;
}
// Build each answer part with real commands: place relative to some board part, then adjust (<= 6 cells per step).
function witness(puzzle) {
  let state = puzzleState(puzzle);
  if (!state) return null;
  const calls = [];
  for (const target of puzzle.solution) {
    const plans = [];
    // place() anchors on the first board part with a name, so only those parts are usable anchors.
    for (const anchor of state.parts.filter((p, i, all) => all.findIndex(q => q.part === p.part) === i)) {
      for (const [relation, [ox, oy]] of Object.entries(LAND)) {
        const steps = [{ name: 'place', arguments: { part: target.part, relation, anchor: anchor.part } }];
        for (let dx = target.x - anchor.x - ox; dx; dx -= Math.sign(dx) * Math.min(6, Math.abs(dx)))
          steps.push({ name: 'adjust', arguments: { part: target.part, direction: dx > 0 ? 'right' : 'left', distance: Math.min(6, Math.abs(dx)) } });
        for (let dy = target.y - anchor.y - oy; dy; dy -= Math.sign(dy) * Math.min(6, Math.abs(dy)))
          steps.push({ name: 'adjust', arguments: { part: target.part, direction: dy > 0 ? 'down' : 'up', distance: Math.min(6, Math.abs(dy)) } });
        plans.push(steps);
      }
    }
    plans.sort((a, b) => a.length - b.length); // shortest command sequence first
    let done = false;
    for (const steps of plans) {
      let s = state, ok = true;
      for (const call of steps) { const r = apply(s, call); if (!r.applied) { ok = false; break; } s = r.state; }
      const placed = ok && s.parts.find((p, i) => i >= s.fixedCount && p.part === target.part);
      if (placed && placed.x === target.x && placed.y === target.y) { state = s; calls.push(...steps); done = true; break; }
    }
    if (!done) return null;
  }
  return { calls, state };
}
function verify(puzzle, { requireEveryPart = false } = {}) {
  if (!puzzle || !Array.isArray(puzzle.fixed) || !Array.isArray(puzzle.bin) || !Array.isArray(puzzle.solution)) return { valid: false, reason: 'malformed' };
  if (![...puzzle.fixed, ...puzzle.solution].every(inBoard) || !puzzle.bin.every(p => SPARE.includes(p))) return { valid: false, reason: 'bad part or cell' };
  if (puzzle.fixed.filter(p => p.part === 'ball').length !== 1 || puzzle.fixed.filter(p => p.part === 'bucket').length !== 1) return { valid: false, reason: 'needs one ball and one bucket' };
  if (!puzzle.solution.length || puzzle.solution.length > 3 || puzzle.fixed.length > 10 || puzzle.bin.length > 5) return { valid: false, reason: 'size' };
  // adjust() moves the first movable part with a name, so answers use each part name once.
  if (new Set(puzzle.solution.map(p => p.part)).size !== puzzle.solution.length) return { valid: false, reason: 'answer repeats a part' };
  const cells = [...puzzle.fixed, ...puzzle.solution].map(p => p.x + ',' + p.y);
  if (new Set(cells).size !== cells.length) return { valid: false, reason: 'overlap' };
  const bin = [...puzzle.bin];
  for (const p of puzzle.solution) { const i = bin.indexOf(p.part); if (i < 0) return { valid: false, reason: 'answer uses a part not in the bin' }; bin.splice(i, 1); }
  if (simulate(puzzle.fixed).won) return { valid: false, reason: 'starting board already wins' };
  const solved = simulate([...puzzle.fixed, ...puzzle.solution]);
  if (!solved.won) return { valid: false, reason: 'answer does not win' };
  const necessary = puzzle.solution.every((_, i) => !simulate([...puzzle.fixed, ...puzzle.solution.filter((__, j) => j !== i)]).won);
  if (requireEveryPart && !necessary) return { valid: false, reason: 'an answer part is unnecessary' };
  const built = witness(puzzle);
  if (!built || !simulate(built.state.parts).won) return { valid: false, reason: 'answer cannot be built with commands' };
  return { valid: true, necessary, steps: built.calls.length, witness: built.calls, elapsed: solved.elapsed };
}
module.exports = { GOAL, SPARE, format, parse, verify, witness, puzzleState };
