// Tiny Tanks on Twilio: the same prompts, adapters, rules and turn code as the local preview, with Sync as the
// display transport. Each Function call does one bounded piece of work:
//   playerMove(text)  — SMS: the command adapter reads the text, the rules apply it (TWILL not yet).
//   twillStep()       — display: TWILL decides (resumable across calls), then its move is applied.
// Every turn is published as a timeline (Sync List items with relative times) that displays play back,
// followed by the authoritative state (Sync Document).
const { randomUUID } = require('node:crypto');
const { createModel } = require('../../../scripts/preview-model.cjs');
const { playTurn, opponentTurn } = require('../../../scripts/play-turn.cjs');
const { opponentPrompt, validateOpponentPlan } = require('../../../scripts/opponent-prompt.cjs');
const { buildCommandPrompt } = require('../../../scripts/command-prompt.cjs');
const { guidedComplete } = require('../../../scripts/guided-decode.cjs');
const { previews, validateSnapshot } = require('../../../assets/ui/state');
const engine = require('./engine.cjs');
const { createSync, syncToken } = require('./sync.cjs');

const ROOM = 'tanks-main', EVENTS = 'tanks-main-events', TWILL_PROMPT = 'twill-notebook-v1';
const BUSY = ['parsing', 'player-shot', 'player-move', 'opponent-thinking', 'opponent-shot', 'opponent-move'];
const fresh = () => structuredClone(previews.tanks);
const commands = createModel({ url: engine.BASE, guided: true, promptVersion: 'phone-arcade-v2', requestExtra: engine.extraFor('command') });

// Collects published events on a virtual clock instead of sleeping through animations.
function timeline(start = Date.now()) {
  let t = 0; const events = [];
  return { start, events, publish: e => events.push({ at: t, ...e }), wait: async ms => { t += ms; }, now: () => start + t };
}
async function flush(sync, doc, events, t0) {
  const turn = randomUUID(), activity = [...(doc.data.activity || [])];
  for (const e of events) {
    if (e.state && !validateSnapshot(e.state)) throw new Error('Refusing to publish an invalid state.');
    await sync.addItem(EVENTS, { turn, t0, at: e.at, ...(e.state ? { state: e.state } : {}), ...(e.activity ? { activity: e.activity } : {}) });
    if (e.activity) activity.push(e.activity);
  }
  const last = [...events].reverse().find(e => e.state)?.state ?? doc.data.state;
  return sync.setDoc(ROOM, { state: last, activity: activity.slice(-16), twillPartial: null, claim: null });
}
async function room(sync) {
  const doc = await sync.getDoc(ROOM);
  return doc ?? { data: { state: fresh(), activity: [], twillPartial: null, claim: null }, revision: null };
}

async function playerMove(sync, text) {
  const doc = await room(sync), state = doc.data.state;
  if (!engine.status().ready) return { reply: 'TWILL is still warming up. Keep the big screen open and text again in about 30 seconds.' };
  if (BUSY.includes(state.phase)) return { reply: 'Hold on, TWILL is still taking its turn.' };
  const result = await commands.infer('tanks', text, state);
  const tl = timeline();
  tl.publish({ activity: { game: 'tanks', text: text.slice(0, 200), label: 'INPUT' } });
  let outcome;
  if (result.validation.kind === 'call') outcome = await playTurn({ state, call: result.call, model: null, publish: tl.publish, wait: tl.wait, now: tl.now, opponent: false });
  else {
    outcome = { state, detail: result.validation.question || 'No game command detected.', applied: false };
    tl.publish({ state, activity: { game: 'tanks', text: outcome.detail.slice(0, 200), label: 'COMMAND FEEDBACK' } });
  }
  await flush(sync, doc, tl.events, tl.start);
  // Only questions and refusals go back by SMS; moves show up on the big screen.
  return { reply: result.validation.kind === 'call' && outcome.applied ? '' : outcome.detail, call: result.call };
}

const post = async (route, body) => {
  const r = await fetch(engine.BASE + route, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(9000) });
  if (!r.ok) throw new Error(`model server ${r.status}`);
  return r.json();
};
// One bounded slice of TWILL's turn. Returns { more: true } when the display should call again.
async function twillStep(sync, { started = Date.now(), budgetMs = 6500 } = {}) {
  const doc = await room(sync), { state, twillPartial, claim } = doc.data;
  if (state.phase !== 'opponent-thinking') return { idle: true };
  if (!engine.status().ready) return { more: true, warming: true };
  if (claim && Date.now() - claim.at < 12000) return { more: true, busy: true }; // another display is on it
  const rev = await sync.setDoc(ROOM, { ...doc.data, claim: { id: randomUUID(), at: Date.now() } }, doc.revision);
  if (!rev) return { more: true, busy: true };
  const p = opponentPrompt(state, TWILL_PROMPT), { prompt } = await post('/apply-template', { messages: p.messages });
  const g = await guidedComplete(post, { prompt, grammar: p.grammar, nPredict: 120, temperature: 0.45, seed: 350, extra: engine.extraFor('twill'), deadline: started + budgetMs, resume: twillPartial });
  if (!g.done) { await sync.setDoc(ROOM, { ...doc.data, claim: null, twillPartial: g.resume }); return { more: true, passes: g.passes }; }
  const raw = g.text.trim();
  const model = { async opponent(s) {
    let plan; try { plan = JSON.parse(raw); } catch { throw new Error('TWILL returned an incomplete shot plan.'); }
    if (!validateOpponentPlan(plan, s)) throw new Error('TWILL returned an invalid or repeated failed action.');
    return { raw, call: { name: plan.name, arguments: plan.arguments }, reply: plan.reply };
  } };
  const tl = timeline();
  const turn = await opponentTurn({ state, model, publish: tl.publish, wait: tl.wait, now: tl.now });
  await flush(sync, { data: { ...doc.data } }, tl.events, tl.start);
  return { done: true, raw, detail: turn.detail };
}

// Engine warm-up, driven by the display one step per call. Warms with the current board's prompts.
async function warmStep(sync, env) {
  const { state } = (await room(sync)).data;
  const ready = state.phase === 'opponent-thinking' ? state : { ...state, phase: 'opponent-thinking' };
  return engine.step(env, {
    command: () => buildCommandPrompt('tanks', 'fire', state, { version: 'phone-arcade-v2' }),
    twill: () => opponentPrompt(ready, TWILL_PROMPT),
  });
}
async function newMatch(sync) { const doc = await room(sync), tl = timeline(); tl.publish({ state: fresh(), activity: { game: 'tanks', text: 'New match. Your turn!', label: 'GAME UPDATE' } }); await flush(sync, doc, tl.events, tl.start); }
module.exports = { createSync, syncToken, playerMove, twillStep, warmStep, newMatch, status: engine.status, ROOM, EVENTS, timeline };
