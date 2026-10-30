// The LLM puzzle designer: the campaign picks difficulty and answer parts per level; the model writes the board
// and its own solution; code accepts a design only if verify() passes. No search fills in a missing answer.
const { PARTS } = require('../assets/ui/state');
const { parse, verify, puzzleState } = require('./machine-puzzles.cjs');
const { prompt, generate } = require('./gen-puzzle-training-v5.cjs');
const ANSWERS = [['ramp'], ['fan'], ['trampoline'], ['fan', 'ramp'], ['ramp', 'trampoline'], ['fan', 'trampoline']];
function campaign(level) {
  const difficulty = level <= 10 ? 'easy' : level <= 25 ? 'medium' : 'hard';
  const pool = difficulty === 'easy' ? ANSWERS.slice(0, 3) : difficulty === 'hard' ? ANSWERS.slice(3) : ANSWERS;
  return { level, difficulty, answer: pool[level % pool.length], spares: difficulty === 'easy' ? level % 2 : difficulty === 'medium' ? 1 : 1 + (level % 2) };
}
function grammar() {
  const part = PARTS.map(p => JSON.stringify(p)).join(' | ');
  return ['root ::= "fixed: " cell (", " cell)* "\\nbin: " part (", " part)* "\\nsolution: " cell (", " cell)*',
    'cell ::= part " " x " " y', `part ::= ${part}`, 'x ::= [0-9] | "1" [0-9] | "20"', 'y ::= [0-9] | "1" [0-2]'].join('\n');
}
// Does the design honour the campaign request? (Verification separately decides whether it is a fair puzzle.)
function matchesRequest(puzzle, request) {
  if (!puzzle) return false;
  const answer = puzzle.solution.map(p => p.part).sort();
  return JSON.stringify(answer) === JSON.stringify([...request.answer].sort()) && puzzle.bin.length - puzzle.solution.length === request.spares;
}
// Seeds differ per level so levels vary; `avoid` lists recent levels' designs, which are rejected as repeats.
async function designPuzzle(model, level, { attempts = 3, temperature = 0.8, seed = 350 + 3 * level, avoid = [] } = {}) {
  const request = campaign(level), tries = [];
  for (let i = 0; i < attempts; i++) {
    const raw = await model.complete({ messages: prompt(level, request.difficulty, request.answer, request.spares), grammar: grammar(),
      nPredict: 140, temperature, seed: seed + i });
    const puzzle = parse(raw), repeat = avoid.includes(raw.trim());
    const check = repeat ? { valid: false, reason: 'repeats a recent level' } : verify(puzzle, { requireEveryPart: true }), fits = matchesRequest(puzzle, request);
    tries.push({ raw, valid: check.valid, reason: check.reason, fits });
    if (check.valid && fits) return { request, attempts, puzzle, state: { ...puzzleState(puzzle), level, title: `Level ${level}: designed by the LLM.` }, witness: check.witness, tries };
  }
  return { request, attempts, puzzle: null, tries };
}
// Fallback when no LLM design passes: a simulator-verified puzzle from the generator, labelled as such.
function generatorPuzzle(level) {
  const { difficulty } = campaign(level);
  for (let k = 0; k < 20; k++) {
    const [row] = generate({ count: 1, seed: `campaign:${level}:${k}`, maxTries: 500, difficulty });
    if (row) return { puzzle: row.puzzle, state: { ...puzzleState(row.puzzle), level, title: `Level ${level}: built by the puzzle generator.` } };
  }
  return null;
}
module.exports = { campaign, grammar, matchesRequest, designPuzzle, generatorPuzzle };
