// Phone Arcade on Twilio: Tiny Tanks and The Incredible Machine with the same prompts, adapters, rules and turn
// code as the local preview, and Sync as the display transport. Each Function call does one bounded piece of work:
//   playerMove(text) — a spoken move for the game the big screen shows (command adapter + rules).
//   twillStep()      — TWILL decides (resumable across calls), then its move is applied.
//   designStep()     — after a solved level, one designer try (resumable); the simulator accepts or rejects it.
// Turns are published as timelines (Sync List items with relative times) plus each game's board (Sync Document).
const { randomUUID } = require('node:crypto');
const { createModel } = require('../../../scripts/preview-model.cjs');
const { playTurn, opponentTurn } = require('../../../scripts/play-turn.cjs');
const { opponentPrompt, validateOpponentPlan } = require('../../../scripts/opponent-prompt.cjs');
const { buildCommandPrompt } = require('../../../scripts/command-prompt.cjs');
const { guidedComplete } = require('../../../scripts/guided-decode.cjs');
const { campaign, grammar: designerGrammar, matchesRequest, generatorPuzzle } = require('../../../scripts/puzzle-designer.cjs');
const { prompt: designerPrompt } = require('../../../scripts/gen-puzzle-training-v5.cjs');
const { parse, verify, puzzleState } = require('../../../scripts/machine-puzzles.cjs');
const { previews, validateSnapshot } = require('../../../assets/ui/state');
const engine = require('./engine.cjs');
const { createSync, syncToken } = require('./sync.cjs');

const ARCADE = 'arcade', EVENTS = 'arcade-events', DOC = { tanks: 'tanks-main', machine: 'machine-main' };
const TWILL_PROMPT = 'twill-notebook-v1', DESIGN_ATTEMPTS = 5, GAMES = ['tanks', 'machine'];
// Speech-recognition hints per game (Twilio <Gather hints>).
const HINTS = { tanks: 'fire, angle, power, degrees, move, left, right, pixels, new match', machine: 'ramp, fan, ball, bucket, trampoline, balloon, candle, scissors, place, put, above, below, left of, right of, move, remove, run the machine' };
const BUSY = ['parsing', 'player-shot', 'player-move', 'opponent-thinking', 'opponent-shot', 'opponent-move', 'machine-running', 'designing'];
const commands = Object.fromEntries(GAMES.map(game => [game, createModel({ url: engine.BASE, guided: true, promptVersion: 'phone-arcade-v2', requestExtra: engine.extraFor('command', game) })]));
const post = async (route, body) => {
  const r = await fetch(engine.BASE + route, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(9000) });
  if (!r.ok) throw new Error(`model server ${r.status}`);
  return r.json();
};

// Collects published events on a virtual clock instead of sleeping through animations.
function timeline(start = Date.now()) {
  let t = 0; const events = [];
  return { start, events, publish: e => events.push({ at: t, ...e }), wait: async ms => { t += ms; }, now: () => start + t };
}
// Long machine runs are thinned so a timeline item stays under Sync's 16 KB limit.
function fit(state) {
  let s = state;
  while (s.motion?.frames && JSON.stringify(s).length > 15000 && s.motion.frames.length > 10) s = { ...s, motion: { ...s.motion, frames: s.motion.frames.filter((f, i, all) => i % 2 === 0 || i === all.length - 1) } };
  return s;
}
async function flush(sync, game, doc, events, t0, extra = {}) {
  const turn = randomUUID(), activity = [...(doc.data.activity || [])];
  for (const e of events) {
    const state = e.state && fit(e.state);
    if (state && !validateSnapshot(state)) throw new Error('Refusing to publish an invalid state.');
    await sync.addItem(EVENTS, { game, turn, t0, at: e.at, ...(state ? { state } : {}), ...(e.activity ? { activity: e.activity } : {}) });
    if (e.activity) activity.push(e.activity);
  }
  const last = [...events].reverse().find(e => e.state)?.state ?? doc.data.state;
  return sync.setDoc(DOC[game], { state: fit(last), activity: activity.slice(-16), twillPartial: null, design: null, claim: null, ...extra });
}
async function room(sync, game) {
  const doc = await sync.getDoc(DOC[game]);
  return doc ?? { data: { state: structuredClone(previews[game]), activity: [], twillPartial: null, design: null, claim: null }, revision: null };
}
const currentGame = async sync => ((await sync.getDoc(ARCADE))?.data?.current === 'machine' ? 'machine' : 'tanks');
async function selectGame(sync, game) { if (GAMES.includes(game)) await sync.setDoc(ARCADE, { current: game }); return { current: game }; }
// Claim a document for one bounded job so two displays never run the same step twice.
async function claim(sync, game, doc) {
  if (doc.data.claim && Date.now() - doc.data.claim.at < 12000) return false;
  return sync.setDoc(DOC[game], { ...doc.data, claim: { id: randomUUID(), at: Date.now() } }, doc.revision);
}

async function playerMove(sync, text) {
  const game = await currentGame(sync), doc = await room(sync, game), state = doc.data.state;
  if (!engine.status().ready) return { game, reply: 'The game is still warming up. Keep the big screen open and try again in about 30 seconds.' };
  if (BUSY.includes(state.phase)) return { game, reply: state.phase === 'designing' ? 'Hold on, the next level is being designed.' : game === 'tanks' ? 'Hold on, TWILL is still taking its turn.' : 'Hold on, the machine is running.' };
  const result = await commands[game].infer(game, text, state);
  const tl = timeline();
  tl.publish({ activity: { game, text: text.slice(0, 200), label: 'INPUT' } });
  let outcome;
  if (result.validation.kind === 'call') {
    outcome = await playTurn({ state, call: result.call, model: {}, publish: tl.publish, wait: tl.wait, now: tl.now, opponent: false });
    // A solved level hands over to the designer, which runs in its own calls (designStep).
    if (game === 'machine' && result.call.name === 'run' && outcome.state.simulation?.won) {
      const level = outcome.state.level + 1;
      tl.publish({ state: { ...outcome.state, phase: 'designing', title: `Level ${outcome.state.level} solved!`, detail: `The LLM is designing level ${level}. The simulator checks every design.` }, activity: { game, text: `The LLM is designing level ${level}.`, label: 'DESIGNER' } });
    }
  } else {
    outcome = { state, detail: result.validation.question || 'No game command detected.', applied: false };
    tl.publish({ state, activity: { game, text: outcome.detail.slice(0, 200), label: 'COMMAND FEEDBACK' } });
  }
  await flush(sync, game, doc, tl.events, tl.start);
  return { game, reply: result.validation.kind === 'call' && outcome.applied ? '' : outcome.detail, call: result.call, won: outcome.state.simulation?.won };
}

// One bounded slice of TWILL's turn. Returns { more: true } when the display should call again.
async function twillStep(sync, { started = Date.now(), budgetMs = 6500 } = {}) {
  const doc = await room(sync, 'tanks'), { state, twillPartial } = doc.data;
  if (state.phase !== 'opponent-thinking') return { idle: true };
  if (!engine.status().ready) return { more: true, warming: true };
  if (!await claim(sync, 'tanks', doc)) return { more: true, busy: true };
  const p = opponentPrompt(state, TWILL_PROMPT), { prompt } = await post('/apply-template', { messages: p.messages });
  const g = await guidedComplete(post, { prompt, grammar: p.grammar, nPredict: 120, temperature: 0.45, seed: 350, extra: engine.extraFor('twill'), deadline: started + budgetMs, resume: twillPartial });
  if (!g.done) { await sync.setDoc(DOC.tanks, { ...doc.data, claim: null, twillPartial: g.resume }); return { more: true, passes: g.passes }; }
  const raw = g.text.trim();
  const model = { async opponent(s) {
    let plan; try { plan = JSON.parse(raw); } catch { throw new Error('TWILL returned an incomplete shot plan.'); }
    if (!validateOpponentPlan(plan, s)) throw new Error('TWILL returned an invalid or repeated failed action.');
    return { raw, call: { name: plan.name, arguments: plan.arguments }, reply: plan.reply };
  } };
  const tl = timeline();
  const turn = await opponentTurn({ state, model, publish: tl.publish, wait: tl.wait, now: tl.now });
  await flush(sync, 'tanks', doc, tl.events, tl.start);
  return { done: true, raw, detail: turn.detail };
}

// One designer try (or a slice of one) for the level after the solved one. Same request, grammar, sampling and
// checks as the local designer; a design is used only if the simulator verifies it and it matches the request.
async function designStep(sync, { started = Date.now(), budgetMs = 6500, attempts = DESIGN_ATTEMPTS } = {}) {
  const doc = await room(sync, 'machine'), s = doc.data.state;
  if (s.phase !== 'designing') return { idle: true };
  if (!engine.status().ready) return { more: true, warming: true };
  if (!await claim(sync, 'machine', doc)) return { more: true, busy: true };
  const level = s.level + 1, request = campaign(level);
  const d = doc.data.design?.level === level ? doc.data.design : { level, tries: [], resume: null };
  const messages = designerPrompt(level, request.difficulty, request.answer, request.spares), { prompt } = await post('/apply-template', { messages });
  const g = await guidedComplete(post, { prompt, grammar: designerGrammar(), nPredict: 140, temperature: 0.8, seed: 350 + 3 * level + d.tries.length, extra: engine.extraFor('designer'), deadline: started + budgetMs, resume: d.resume });
  if (!g.done) { await sync.setDoc(DOC.machine, { ...doc.data, claim: null, design: { ...d, resume: g.resume } }); return { more: true, attempt: d.tries.length + 1 }; }
  const raw = g.text.trim(), puzzle = parse(raw), recent = s.recentDesigns || [];
  const check = recent.includes(raw) ? { valid: false, reason: 'repeats a recent level' } : verify(puzzle, { requireEveryPart: true });
  const fits = matchesRequest(puzzle, request), tries = [...d.tries, { raw, valid: check.valid, reason: check.reason, fits }];
  const tl = timeline();
  if (check.valid && fits) {
    tl.publish({ state: { ...puzzleState(puzzle), level, title: `Level ${level}: designed by the LLM.`, detail: 'Designed by the LLM and checked by the simulator. Place parts, then say “run the machine”.', designer: { source: 'model' }, recentDesigns: [...recent, raw].slice(-10) },
      activity: { game: 'machine', text: `Level ${level} was designed by the LLM and passed the simulator check on try ${tries.length} of ${attempts}.`, label: 'DESIGNER · MODEL' } });
    await flush(sync, 'machine', doc, tl.events, tl.start);
    return { done: true, source: 'model', tries };
  }
  const why = check.reason || 'does not match the request';
  if (tries.length >= attempts) {
    const fallback = generatorPuzzle(level), detail = `None of the LLM's ${attempts} designs passed the simulator check. This level comes from the puzzle generator instead.`;
    tl.publish({ state: { ...fallback.state, detail: detail.slice(0, 200), designer: { source: 'generator' }, recentDesigns: recent }, activity: { game: 'machine', text: detail.slice(0, 200), label: 'DESIGNER · FALLBACK' } });
    await flush(sync, 'machine', doc, tl.events, tl.start);
    return { done: true, source: 'generator', tries };
  }
  tl.publish({ state: { ...s, detail: `The LLM is designing level ${level}. Try ${tries.length} of ${attempts} was rejected: ${why}.`.slice(0, 200) }, activity: { game: 'machine', text: `Try ${tries.length}: rejected (${why}).`, label: 'DESIGNER' } });
  await flush(sync, 'machine', doc, tl.events, tl.start, { design: { level, tries, resume: null } });
  return { more: true, rejected: why, tries: tries.length };
}

// Engine warm-up, driven by the display one step per call. Warms with the current boards' prompts.
async function warmStep(sync, env) {
  const tanks = (await room(sync, 'tanks')).data.state, machine = (await room(sync, 'machine')).data.state, next = campaign(machine.level + 1);
  return engine.step(env, {
    command: game => buildCommandPrompt(game, game === 'tanks' ? 'fire' : 'run the machine', game === 'tanks' ? tanks : machine, { version: 'phone-arcade-v2' }),
    twill: () => opponentPrompt({ ...tanks, phase: 'opponent-thinking' }, TWILL_PROMPT),
    designer: () => ({ messages: designerPrompt(machine.level + 1, next.difficulty, next.answer, next.spares) }),
  });
}
module.exports = { HINTS, createSync, syncToken, playerMove, twillStep, designStep, warmStep, selectGame, currentGame, status: engine.status, DOC, EVENTS, ARCADE, timeline, fit };
