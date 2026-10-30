// Phone Arcade on Twilio: Tiny Tanks and The Incredible Machine with the same prompts, rules and turn code as the
// local preview, and Sync as the display transport. The model's one job is understanding the player: Granite with
// the command adapter turns what was said into a game command. TWILL is the rule-based bot and machine levels come
// from the verified generator, so a whole turn (player, then TWILL or the next level) runs in one Function call.
// Turns are published as timelines (Sync List items with relative times) plus each game's board (Sync Document).
const { randomUUID } = require('node:crypto');
const { createModel } = require('../../../scripts/preview-model.cjs');
const { playCommand } = require('../../../scripts/play-turn.cjs');
const { buildCommandPrompt } = require('../../../scripts/command-prompt.cjs');
const { describe } = require('../../../games/shared/commands');
const { twill } = require('../../../games/tanks/twill');
const { previews, validateSnapshot } = require('../../../assets/ui/state');
const engine = require('./engine.cjs');
const { createSync, syncToken } = require('./sync.cjs');

const ARCADE = 'arcade', EVENTS = 'arcade-events', DOC = { tanks: 'tanks-main', machine: 'machine-main' }, GAMES = ['tanks', 'machine'];
// Speech-recognition hints per game (Twilio <Gather hints>).
const HINTS = { tanks: 'fire, angle, power, degrees, move, left, right, pixels, new match', machine: 'ramp, fan, ball, bucket, trampoline, balloon, candle, scissors, place, put, above, below, left of, right of, move, remove, run the machine' };
// The shipped command adapter and its prompt version (services/arcade/model.json).
const { promptVersion: PROMPT } = require('../model.json');
const commands = Object.fromEntries(GAMES.map(game => [game, createModel({ url: engine.BASE, guided: true, promptVersion: PROMPT, requestExtra: engine.extraFor(game) })]));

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
async function flush(sync, game, doc, events, t0) {
  const turn = randomUUID(), activity = [...(doc.data.activity || [])];
  for (const e of events) {
    const state = e.state && fit(e.state);
    if (state && !validateSnapshot(state)) throw new Error('Refusing to publish an invalid state.');
    await sync.addItem(EVENTS, { game, turn, t0, at: e.at, ...(state ? { state } : {}), ...(e.activity ? { activity: e.activity } : {}) });
    if (e.activity) activity.push(e.activity);
  }
  const last = [...events].reverse().find(e => e.state)?.state ?? doc.data.state;
  return sync.setDoc(DOC[game], { state: fit(last), activity: activity.slice(-16) });
}
// A missing, empty or invalid board (e.g. a document a display created before any move) starts a fresh game.
async function room(sync, game) {
  const doc = await sync.getDoc(DOC[game]);
  if (doc && validateSnapshot(doc.data?.state) && doc.data.state.game === game) return { ...doc, data: { ...doc.data, activity: Array.isArray(doc.data.activity) ? doc.data.activity : [] } };
  return { data: { state: structuredClone(previews[game]), activity: [] }, revision: doc?.revision ?? null };
}
const currentGame = async sync => ((await sync.getDoc(ARCADE))?.data?.current === 'machine' ? 'machine' : 'tanks');
async function selectGame(sync, game) { if (GAMES.includes(game)) await sync.setDoc(ARCADE, { current: game }); return { current: game }; }

// game comes from the endpoint (/move-tanks or /move-machine).
async function playerMove(sync, text, game) {
  if (!GAMES.includes(game)) throw new Error('Unknown game: ' + game);
  const doc = await room(sync, game), state = doc.data.state;
  if (!engine.status().ready) return { game, reply: 'The game is still warming up. Keep the big screen open and try again in about 30 seconds.' };
  const result = await commands[game].infer(game, text, state);
  const tl = timeline();
  tl.publish({ activity: { game, text: text.slice(0, 200), label: 'INPUT' } });
  tl.publish({ activity: { game, text: describe(result.call), label: 'AI UNDERSTOOD' } });
  let outcome;
  if (result.validation.kind === 'call') outcome = await playCommand({ state, call: result.call, model: twill, publish: tl.publish, wait: tl.wait, now: tl.now });
  else {
    outcome = { state, detail: result.validation.question || 'No game command detected.', applied: false };
    tl.publish({ state, activity: { game, text: outcome.detail.slice(0, 200), label: 'COMMAND FEEDBACK' } });
  }
  await flush(sync, game, doc, tl.events, tl.start);
  return { game, reply: result.validation.kind === 'call' && outcome.applied ? '' : outcome.detail, call: result.call, won: game === 'machine' && result.call?.name === 'run' && outcome.state.level > state.level };
}

// What the phone says: the greeting per game, and a short line after each move.
const GREETING = { tanks: 'Tiny Tanks! Watch the big screen and say a move, like fire at 45 degrees, power 70, or move left 20.',
  machine: 'The Incredible Machine! Watch the big screen and say a move, like put the ramp below the ball, then say run the machine.' };
const LINES = { fire: 'Shot away! Watch the screen.', adjust_shot: 'Shot away! Watch the screen.', repeat_shot: 'Same again! Watch the screen.',
  move: 'On the move! Watch the screen.', reverse_move: 'Going back! Watch the screen.', new_match: 'New match. Your turn!',
  place: 'Placed. Say run the machine when you are ready.', adjust: 'Adjusted.', remove: 'Removed.', undo: 'Undone.', run: 'Here goes!' };
const spokenLine = r => r.reply || (r.won ? 'You solved it! Here comes the next level.' : LINES[r.call?.name] || 'Done. Watch the screen.');

// Engine warm-up, driven by the display one step per call. Warms with the current boards' prompts.
async function warmStep(sync, env) {
  const boards = { tanks: (await room(sync, 'tanks')).data.state, machine: (await room(sync, 'machine')).data.state };
  return engine.step(env, { command: game => buildCommandPrompt(game, game === 'tanks' ? 'fire' : 'run the machine', boards[game], { version: PROMPT }) });
}
module.exports = { HINTS, GREETING, spokenLine, createSync, syncToken, playerMove, warmStep, selectGame, currentGame, status: engine.status, DOC, EVENTS, ARCADE, timeline, fit };
