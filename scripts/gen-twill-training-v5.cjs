// TWILL behaviour/dialogue supervision, notebook prompt (v5). Matches are played through the real playTurn() loop, so every prompt is
// exactly the state the runtime opponent sees. The offline teacher reads only that observation (no shot search);
// several teacher styles per situation keep TWILL from learning one fixed rule. The runtime never uses the teacher.
const { createHash } = require('node:crypto');
const { previews } = require('../assets/ui/state');
const { buildOpponentPrompt, buildTwillNotebook, validateOpponentPlan } = require('./opponent-prompt.cjs');
const { seededRandom } = require('./seeded-random.cjs');
const { playTurn } = require('./play-turn.cjs');
const { newTerrain, terrainAt } = require('../games/tanks/match');
const VERSION = 'twill-v5';
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const splitFor = family => { const n = parseInt(hash(family).slice(0, 8), 16) % 10; return n === 8 ? 'validation' : n === 9 ? 'test' : 'train'; };
const rng = seed => seededRandom(String(seed));
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

const { LINES, teacher } = require('../games/tanks/twill');

function playerShot(s, skill, r) {
  const me = s.players[0], them = s.players[1], last = s.lastShots?.[0];
  const sameSpot = last && last.shooterX === me.x && last.targetX === them.x;
  let angle = last?.angle ?? 45, power;
  if (sameSpot && !last.hit) power = last.power + Math.sign(-last.miss) * clamp(Math.round(Math.abs(last.miss) / 12), 1, 15);
  else if (sameSpot) power = last.power;
  else power = Math.round(34 + .062 * Math.abs(them.x - me.x) + (r() * 2 - 1) * 3 * skill);
  power = clamp(Math.round(power + (r() * 2 - 1) * skill), 1, 100);
  return { name: 'fire', arguments: { angle, power } };
}

async function trajectory(n) {
  const family = `twill5:${n}`, split = splitFor(family), r = rng(family), rows = [];
  const style = { dodge: [.35, .7, 1][n % 3], preferRight: r(), k: [1 / 10, 1 / 12, 1 / 15][Math.floor(n / 3) % 3], patience: 3 + (n % 3), angle: [40, 45, 50, 55][n % 4], noise: [8, 14, 20][Math.floor(n / 5) % 3] };
  let s = structuredClone(previews.tanks); s.terrain = newTerrain(); s.wind = Math.round(r() * 10 - 5);
  s.players[0].x = 60 + Math.floor(r() * 240); s.players[1].x = 520 + Math.floor(r() * 320);
  s.players[0].health = [100, 100, 65][n % 3]; s.players[1].health = [100, 100, 65, 30][Math.floor(n / 2) % 4];
  s.players.forEach(p => { p.y = terrainAt(s.terrain, p.x) - 18; });
  const skill = [3, 6, 10][Math.floor(n / 4) % 3];
  const model = { async opponent(state) {
    const prompt = buildTwillNotebook(state), { plan, category } = teacher(prompt.observation, style, r);
    if (!validateOpponentPlan(plan, state)) throw new Error('Invalid teacher plan: ' + JSON.stringify(plan));
    rows.push({ version: VERSION, task: 'opponent-v5', promptVersion: prompt.version, family, split, category, state: structuredClone(state), gold: plan,
      messages: [...prompt.messages, { role: 'assistant', content: JSON.stringify(plan) }] });
    return { call: { name: plan.name, arguments: plan.arguments }, reply: plan.reply };
  } };
  for (let turn = 0; turn < 12 && !s.winner; turn++) {
    const room = s.players[1].x - s.players[0].x - 80;
    const call = r() < .12 && room > 20 ? { name: 'move', arguments: { direction: r() < .5 && s.players[0].x > 70 ? 'left' : 'right', distance: clamp(10 + Math.floor(r() * 40), 10, Math.max(10, room)) } } : playerShot(s, skill, r);
    const out = await playTurn({ state: s, call, model, publish: () => {}, wait: async () => {}, now: () => 0 });
    if (out.opponent?.error) throw new Error(out.opponent.error);
    s = out.state; delete s.motion;
  }
  return rows;
}
async function twillRows(count = 260) {
  const rows = [];
  for (let n = 0; n < count; n++) rows.push(...await trajectory(n));
  return rows;
}
module.exports = { twillRows, teacher, playerShot, rng, LINES, VERSION, splitFor };
