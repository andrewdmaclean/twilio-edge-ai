// Bundle entry for the Phone Arcade Service: two separate games plus the shared model's warm-up and Sync access.
const core = require('./core.cjs');
const tanks = require('./tanks.cjs');
const machine = require('./machine.cjs');

// Model warm-up, driven by the big screens one step per call; caches each game's prompt in its own slot.
async function warmStep(sync, env) {
  const boards = { tanks: (await tanks.room(sync)).data.state, machine: (await machine.room(sync)).data.state };
  return core.engine.step(env, { command: g => (g === 'tanks' ? tanks : machine).prompt(boards[g]) });
}
module.exports = { tanks, machine, warmStep, status: core.engine.status, createSync: core.createSync, syncToken: core.syncToken, timeline: core.timeline, fit: core.fit };
