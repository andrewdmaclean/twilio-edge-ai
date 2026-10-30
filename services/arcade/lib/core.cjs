// The one thing both games share: the model (Granite + command adapter in this Function's llama-server, see
// engine.cjs) and the plumbing that runs a turn on it. Each game (tanks.cjs, machine.cjs) brings its own board,
// events list, words and rules, and gets its own prompt-cache slot on the model.
// A turn is published as a timeline (Sync List items with relative times) plus the board (Sync Document).
const { randomUUID } = require('node:crypto');
const { createModel } = require('../../../scripts/preview-model.cjs');
const { playCommand } = require('../../../scripts/play-turn.cjs');
const { buildCommandPrompt } = require('../../../scripts/command-prompt.cjs');
const { describe } = require('../../../games/shared/commands');
const { previews, validateSnapshot } = require('../../../assets/ui/state');
const engine = require('./engine.cjs');
const { createSync, syncToken } = require('./sync.cjs');
// The shipped command adapter's prompt version (services/arcade/model.json).
const { promptVersion: PROMPT } = require('../model.json');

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

// One game on the shared model. config: { game, doc, events, opponent, won(before, after) }.
function createGame({ game, doc: DOC, events: EVENTS, opponent = {}, won = () => false }) {
  const commands = createModel({ url: engine.BASE, guided: true, promptVersion: PROMPT, requestExtra: engine.extraFor(game) });
  // A missing, empty or invalid board (e.g. a document created before any move) starts a fresh game.
  async function room(sync) {
    const doc = await sync.getDoc(DOC);
    if (doc && validateSnapshot(doc.data?.state) && doc.data.state.game === game) return { ...doc, data: { ...doc.data, activity: Array.isArray(doc.data.activity) ? doc.data.activity : [] } };
    return { data: { state: structuredClone(previews[game]), activity: [] }, revision: doc?.revision ?? null };
  }
  async function flush(sync, doc, events, t0) {
    const turn = randomUUID(), activity = [...doc.data.activity];
    for (const e of events) {
      const state = e.state && fit(e.state);
      if (state && !validateSnapshot(state)) throw new Error('Refusing to publish an invalid state.');
      await sync.addItem(EVENTS, { turn, t0, at: e.at, ...(state ? { state } : {}), ...(e.activity ? { activity: e.activity } : {}) });
      if (e.activity) activity.push(e.activity);
    }
    const last = [...events].reverse().find(e => e.state)?.state ?? doc.data.state;
    return sync.setDoc(DOC, { state: fit(last), activity: activity.slice(-16) });
  }
  // A spoken move: the model reads it, the rules play it (and the opponent's reply), one Function call.
  async function playerMove(sync, text) {
    const doc = await room(sync), state = doc.data.state;
    if (!engine.status().ready) return { reply: 'The game is still warming up. Keep the big screen open and try again in about 30 seconds.' };
    const result = await commands.infer(game, text, state);
    const tl = timeline();
    tl.publish({ activity: { game, text: text.slice(0, 200), label: 'INPUT' } });
    tl.publish({ activity: { game, text: describe(result.call), label: 'AI UNDERSTOOD' } });
    let outcome;
    if (result.validation.kind === 'call') outcome = await playCommand({ state, call: result.call, model: opponent, publish: tl.publish, wait: tl.wait, now: tl.now });
    else {
      outcome = { state, detail: result.validation.question || 'No game command detected.', applied: false };
      tl.publish({ state, activity: { game, text: outcome.detail.slice(0, 200), label: 'COMMAND FEEDBACK' } });
    }
    await flush(sync, doc, tl.events, tl.start);
    return { reply: result.validation.kind === 'call' && outcome.applied ? '' : outcome.detail, call: result.call, won: won(state, outcome.state) };
  }
  // This game's current command prompt, for warming its cache slot on the model.
  const prompt = state => buildCommandPrompt(game, game === 'tanks' ? 'fire' : 'run the machine', state, { version: PROMPT });
  return { game, room, playerMove, prompt };
}
module.exports = { createGame, createSync, syncToken, timeline, fit, engine };
