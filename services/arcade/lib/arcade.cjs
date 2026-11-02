// Bundle entry for the Phone Arcade Service: two separate games plus the shared model's warm-up and Sync access.
const core = require('./core.cjs');
const tanks = require('./tanks.cjs');
const machine = require('./machine.cjs');

// The caller's keypad choice at /arcade, for open screens to navigate to that game's page.
const CHOICE = 'arcade';
async function choose(sync, game) {
  if (!['tanks', 'machine'].includes(game)) throw new Error('Unknown game: ' + game);
  await sync.setDoc(CHOICE, { game, at: Date.now() });
}

// Model warm-up, driven by the big screens one step per call; caches each game's prompt in its own slot.
async function warmStep(sync, env) {
  const boards = { tanks: (await tanks.room(sync)).data.state, machine: (await machine.room(sync)).data.state };
  return core.engine.step(env, { command: g => (g === 'tanks' ? tanks : machine).prompt(boards[g]) });
}
module.exports = { tanks, machine, choose, warmStep, status: core.engine.status, createSync: core.createSync, syncToken: core.syncToken, timeline: core.timeline, fit: core.fit };
