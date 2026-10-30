// Generates fine-tuning data for Granite-4.0-350M's three game jobs, as chat messages in Granite's own
// <tool_call>{json}</tool_call> output format but with short system prompts (no full tool schemas, which cost
// ~660 prompt tokens per call on Twilio):
//   commands  - player text/speech -> one tool call, a short question when a value is missing, or <no_call>
//   opponent  - shot notebook (from games/tanks/physics.js) -> "Thought: ...\nShot: angle A, power P"
//   puzzle    - campaign position -> puzzle JSON {goal, fixed, bin}
// Usage: node scripts/gen-granite-data.cjs [outDir=data/granite-games] [seed=350]
const fs = require('fs');
const path = require('path');
const { shoot, describeMiss } = require('../games/tanks/physics.js');

const OUT = process.argv[2] || 'data/granite-games';
let seed = Number(process.argv[3] || 350);
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const pick = (xs) => xs[Math.floor(rand() * xs.length)];
const int = (lo, hi) => lo + Math.floor(rand() * (hi - lo + 1));
const chance = (p) => rand() < p;

// ---------- shared ----------
const call = (name, args) => `<tool_call>\n${JSON.stringify({ name, arguments: args })}\n</tool_call>`;
const NO_CALL = '<no_call>';
const NUMBER_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve',
  'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
function words(n) { // speech-to-text sometimes spells numbers out
  if (n < 20) return NUMBER_WORDS[n];
  if (n === 100) return 'one hundred';
  return TENS[Math.floor(n / 10)] + (n % 10 ? ` ${NUMBER_WORDS[n % 10]}` : '');
}
const num = (n) => (chance(0.2) ? words(n) : String(n));
// Light speech/typing noise: fillers, case, punctuation, a few common mishearings.
function noisy(text) {
  let t = text;
  if (chance(0.12)) t = `${pick(['ok', 'uh', 'um', 'alright', 'okay so', 'hey'])} ${t}`;
  if (chance(0.1)) t = `${t} ${pick(['please', 'now', 'thanks', 'go'])}`;
  if (chance(0.08)) t = t.replace(/\bangle\b/, 'angel');
  if (chance(0.05)) t = t.replace(/\bpower\b/, 'powder');
  if (chance(0.3)) t = t.charAt(0).toUpperCase() + t.slice(1);
  if (chance(0.15)) t += pick(['!', '.', '?']);
  if (chance(0.05)) t = t.toUpperCase();
  return t;
}

// ---------- commands: Tiny Tanks ----------
const TANKS_SYSTEM = 'Tiny Tanks commands. Tools: fire(angle 0-90, power 0-100); move(direction, distance 0-100); '
  + 'new_match(). Reply with one <tool_call>{json}</tool_call> using only '
  + 'values the player said, a short question if a required value is missing or out of range, or <no_call> if it is not a command.';

function tanksCommand() {
  const r = rand();
  if (r < 0.32) { // fire, complete
    const a = int(0, 90);
    const p = int(0, 100);
    const A = num(a);
    const P = num(p);
    const text = pick([`angle ${A}, power ${P}`, `fire at ${A} degrees with ${P} power`, `shoot ${A} ${P}`, `${A} and ${P}`,
      `set my shot to ${A} degrees at ${P} power`, `aim ${A} power ${P} and fire`, `launch at angle ${A} using power ${P}`,
      `go ${A} degrees ${P} power`, `power ${P} angle ${A}`, `fire! angle ${A} power ${P}`, `${A} degrees, ${P} percent power`,
      `try angle ${A} with power ${P}`, `hit them with ${P} power at ${A} degrees`]);
    return { text, out: call('fire', { angle: a, power: p }) };
  }
  if (r < 0.42) { // fire, a value missing: null = "not said"; the game asks for it
    const which = pick(['angle', 'power']);
    const v = which === 'angle' ? int(0, 100) : int(0, 90);
    const text = which === 'angle' ? pick([`fire with power ${num(v)}`, `power ${num(v)}`, `shoot at ${num(v)} power`])
      : pick([`fire at angle ${num(v)}`, `angle ${num(v)}`, `shoot at ${num(v)} degrees`, 'fire!', 'shoot']);
    if (/fire!|^shoot$/.test(text)) return { text, out: call('fire', { angle: null, power: null }) };
    return { text, out: call('fire', which === 'angle' ? { angle: null, power: v } : { angle: v, power: null }) };
  }
  if (r < 0.46) { // out of range: copy what was said; the game rejects it
    const [a, p] = chance(0.5) ? [int(91, 180), int(0, 100)] : [int(0, 90), int(101, 200)];
    return { text: `angle ${a}, power ${p}`, out: call('fire', { angle: a, power: p }) };
  }
  if (r < 0.58) { // move
    const dir = pick(['left', 'right']);
    const d = int(1, 100);
    const text = pick([`move ${dir} ${num(d)}`, `drive ${dir} ${num(d)}`, `go ${dir} ${num(d)} pixels`, `roll ${num(d)} to the ${dir}`,
      `back up ${num(d)} to the ${dir}`, `shift ${dir} by ${num(d)}`]);
    return { text, out: call('move', { direction: dir, distance: d }) };
  }
  if (r < 0.62) { // move, distance missing
    const dir = pick(['left', 'right', null]);
    const text = dir ? pick([`move ${dir} a bit`, `go ${dir}`, `drive ${dir}`]) : pick(['move over', 'back up', 'move']);
    return { text, out: call('move', { direction: dir, distance: null }) };
  }
  if (r < 0.70) { // new_match
    return { text: pick(['rematch', 'new match', 'play again', 'start over', "let's go again", 'new game']), out: call('new_match', {}) };
  }
  if (r < 0.80) { // negated or deferred
    return { text: pick(["don't fire yet", 'wait', 'hold on', 'not yet', "don't move", 'never mind']), out: NO_CALL };
  }
  return { text: pick(['lol', 'nice shot', 'hi', 'what is the wind?', 'who is winning', 'ugh', 'that was close', 'how do I play?', 'thanks', 'ha']), out: NO_CALL };
}

// ---------- commands: The Incredible Machine ----------
// 8 distinct parts, 4 directions. Players say "under", "on top of", "to the left of"...; the call uses the 4 words.
const PARTS = ['ball', 'ramp', 'bucket', 'balloon', 'fan', 'candle', 'trampoline', 'scissors'];
const SAID = { above: ['above', 'on top of', 'on', 'over'], below: ['below', 'under', 'underneath', 'beneath'],
  'left of': ['left of', 'to the left of'], 'right of': ['right of', 'to the right of'] };
const MACHINE_SYSTEM = 'Incredible Machine commands. Tools: place(part, relation: above|below|left of|right of, anchor); remove(part); '
  + 'run(). Reply with one <tool_call>{json}</tool_call>, a short question if a required value is missing, or <no_call> if it is not a command.';

function machineCommand() {
  const r = rand();
  if (r < 0.45) {
    const part = pick(PARTS);
    let anchor = pick(PARTS);
    while (anchor === part) anchor = pick(PARTS);
    const relation = pick(Object.keys(SAID));
    const rel = pick(SAID[relation]);
    const text = pick([`put the ${part} ${rel} the ${anchor}`, `place ${part} ${rel} ${anchor}`, `add a ${part} ${rel} the ${anchor}`,
      `drop the ${part} ${rel} the ${anchor}`, `${part} ${rel} ${anchor}`, `can you put the ${part} ${rel} the ${anchor}`]);
    return { text, out: call('place', { part, relation, anchor }) };
  }
  if (r < 0.53) {
    const part = pick(PARTS);
    const anchor = pick(PARTS.filter((x) => x !== part));
    return pick([
      { text: `put the ${part} somewhere`, out: call('place', { part, relation: null, anchor: null }) },
      { text: `place the ${part}`, out: call('place', { part, relation: null, anchor: null }) },
      { text: 'add a part', out: call('place', { part: null, relation: null, anchor: null }) },
      { text: `put it ${pick(SAID.above)} the ${anchor}`, out: call('place', { part: null, relation: 'above', anchor }) },
    ]);
  }
  if (r < 0.68) {
    const part = pick(PARTS);
    return { text: pick([`take out the ${part}`, `remove the ${part}`, `delete the ${part}`, `get rid of the ${part}`, `no ${part}`]), out: call('remove', { part }) };
  }
  if (r < 0.80) {
    return { text: pick(['run it', 'go', 'test the setup', 'start the machine', "let's see it", 'run', 'try it', 'press play']), out: call('run', {}) };
  }
  if (r < 0.87) {
    return { text: pick(["don't run it yet", 'wait', 'hold on', "don't remove anything"]), out: NO_CALL };
  }
  return { text: pick(['what part should I use?', 'this is hard', 'how do I win?', 'lol', 'hint please', 'cool', 'why did it fail?']), out: NO_CALL };
}

// ---------- opponent ----------
const OPPONENT_SYSTEM = 'You are the Tiny Tanks AI gunner. Read your notebook and reply with exactly two lines:\n'
  + 'Thought: <one short sentence about what to change>\nShot: angle <0-90>, power <0-100>';
const clampP = (p) => Math.max(10, Math.min(100, Math.round(p)));

function situation() {
  return { dx: pick([-1, 1]) * int(240, 640), dy: int(-60, 80), wind: int(-5, 5) };
}
function windWords(w, dx) {
  if (w === 0) return 'calm';
  const helps = Math.sign(w) === Math.sign(dx);
  return `${Math.abs(w)} ${w > 0 ? 'right' : 'left'} (${helps ? 'behind you' : 'against you'})`;
}
// The teacher only uses what the notebook shows: fixed angle, power adjusted by secant/bracketing.
function nextShot(sit, history) {
  const angle = history.length ? history[history.length - 1].angle : pick([40, 45, 50, 55]);
  if (!history.length) {
    const base = 30 + Math.abs(sit.dx) * 0.09 + sit.dy * 0.05 - Math.sign(sit.wind * sit.dx) * Math.abs(sit.wind) * 1.2;
    return { angle, power: clampP(base + int(-6, 6)), thought: pick(['First shot, so a middle-range guess.', 'No data yet; starting with a safe guess.', 'Opening shot to find the range.']) };
  }
  const last = history[history.length - 1];
  const known = history.filter((h) => h.miss !== null);
  const shorts = known.filter((h) => h.miss < 0);
  const longs = known.filter((h) => h.miss > 0);
  if (last.miss === null) return { angle, power: clampP(last.power + 15), thought: 'That fell short of the hill; much more power.' };
  if (shorts.length && longs.length) {
    const s = shorts.reduce((a, b) => (Math.abs(b.miss) < Math.abs(a.miss) ? b : a));
    const l = longs.reduce((a, b) => (Math.abs(b.miss) < Math.abs(a.miss) ? b : a));
    const power = clampP(s.power + ((l.power - s.power) * -s.miss) / (l.miss - s.miss));
    return { angle, power, thought: pick([`Bracketed between power ${s.power} and ${l.power}; aiming between them.`,
      `${Math.abs(s.miss)} short at ${s.power}, ${l.miss} long at ${l.power}, so in between.`]) };
  }
  // Only one side known: step from the closest shot on that side (what the notebook shows).
  const near = (shorts.length ? shorts : longs).reduce((a, b) => (Math.abs(b.miss) < Math.abs(a.miss) ? b : a));
  const k = 0.075; // ~13 px per power unit at mid range
  const step = Math.max(1, Math.round(Math.abs(near.miss) * k));
  const power = clampP(near.power + (near.miss < 0 ? step : -step));
  return { angle, power, thought: near.miss < 0 ? pick([`${Math.abs(near.miss)} short at power ${near.power}, so more power.`, `Still short by ${Math.abs(near.miss)}; adding power.`])
    : pick([`${near.miss} long at power ${near.power}, so less power.`, `Overshot by ${near.miss}; easing off.`]) };
}
function opponentExample() {
  const sit = situation();
  const history = [];
  const turns = int(0, 8);
  for (let i = 0; i < turns; i++) {
    const s = nextShot(sit, history);
    const miss = shoot({ ...sit, angle: s.angle, power: s.power });
    if (miss !== null && Math.abs(miss) <= 6) break; // already a hit; no need for another
    history.push({ angle: s.angle, power: s.power, miss });
  }
  const target = `${Math.abs(sit.dx)} px ${sit.dx < 0 ? 'left' : 'right'}, ${Math.abs(sit.dy)} px ${sit.dy >= 0 ? 'higher' : 'lower'}`;
  // The notebook shows only the closest short and closest long so far: the right power lies between them.
  const closest = (xs) => xs.reduce((a, b) => (Math.abs(b.miss) < Math.abs(a.miss) ? b : a), xs[0]);
  const s = closest(history.filter((h) => h.miss !== null && h.miss < 0));
  const l = closest(history.filter((h) => h.miss !== null && h.miss > 0));
  const fellShort = history.length && history[history.length - 1].miss === null ? history[history.length - 1] : null;
  const lines = [s && `Closest short: angle ${s.angle}, power ${s.power} -> ${-s.miss} px short`,
    l && `Closest long: angle ${l.angle}, power ${l.power} -> ${l.miss} px long`,
    fellShort && `Last shot: angle ${fellShort.angle}, power ${fellShort.power} -> fell short of the hill`].filter(Boolean);
  const user = `Notebook:\nTarget: ${target}. Wind: ${windWords(sit.wind, sit.dx)}.\n${lines.length ? lines.join('\n') : 'No shots yet.'}\nYour next shot?`;
  const next = nextShot(sit, history);
  return { text: user, out: `Thought: ${next.thought}\nShot: angle ${next.angle}, power ${next.power}`, meta: { sit, next } };
}

// ---------- puzzle designer (structure only until the simulator exists) ----------
const PUZZLE_SYSTEM = 'Design the next Rube Goldberg puzzle. Allowed parts: ' + PARTS.join(', ') + '. Output only JSON: '
  + '{"goal": string, "fixed": [{"part": string, "x": 0-20, "y": 0-12}], "bin": [string]}';
const GOALS = [['ball', 'bucket', 'Get the ball into the bucket.'], ['balloon', 'scissors', 'Pop the balloon.'], ['candle', 'fan', 'Blow out the candle.']];
function puzzleExample() {
  const n = int(1, 40);
  const level = n < 10 ? 'easy' : n < 25 ? 'medium' : 'hard';
  const [subject, target, goal] = pick(GOALS);
  const total = level === 'easy' ? int(3, 4) : level === 'medium' ? int(5, 6) : int(7, 8);
  const fixedCount = Math.max(2, Math.round(total * (level === 'easy' ? 0.6 : 0.45)));
  const fixed = [{ part: subject, x: int(0, 6), y: int(8, 12) }, { part: target, x: int(14, 20), y: int(0, 3) }];
  const pool = PARTS.filter((p) => p !== subject && p !== target);
  while (fixed.length < fixedCount) fixed.push({ part: pick(pool), x: int(0, 20), y: int(0, 12) });
  const bin = [];
  while (bin.length < total - fixed.length) bin.push(pick(pool));
  return { text: `Puzzle ${n} of the campaign: ${level}, ${total} parts in total.`, out: JSON.stringify({ goal, fixed, bin }) };
}

// ---------- write ----------
const JOBS = [
  ['tanks-commands', TANKS_SYSTEM, tanksCommand, 1300],
  ['machine-commands', MACHINE_SYSTEM, machineCommand, 1500],
  ['opponent', OPPONENT_SYSTEM, opponentExample, 1600],
  ['puzzle', PUZZLE_SYSTEM, puzzleExample, 500],
];
const splits = { train: [], validation: [], test: [] };
const seen = new Set();
for (const [task, system, make, count] of JOBS) {
  let made = 0;
  let tries = 0;
  while (made < count && tries++ < count * 20) {
    const ex = make();
    const text = task.endsWith('commands') ? noisy(ex.text) : ex.text;
    const key = `${task}|${text}`;
    // Puzzle prompts repeat on purpose: the same campaign slot should yield many different designs.
    if (task !== 'puzzle' && seen.has(key)) continue;
    seen.add(key);
    const row = { task, messages: [{ role: 'system', content: system }, { role: 'user', content: text }, { role: 'assistant', content: ex.out }] };
    const r = rand();
    (r < 0.9 ? splits.train : r < 0.95 ? splits.validation : splits.test).push(row);
    made++;
  }
}
fs.mkdirSync(OUT, { recursive: true });
for (const [name, rows] of Object.entries(splits)) {
  fs.writeFileSync(path.join(OUT, `${name}.jsonl`), rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
}
const count = (rows) => rows.reduce((m, r) => ({ ...m, [r.task]: (m[r.task] || 0) + 1 }), {});
console.log(JSON.stringify({ out: OUT, train: count(splits.train), validation: count(splits.validation), test: count(splits.test) }));
