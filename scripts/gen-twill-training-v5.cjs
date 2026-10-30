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

// Short, first-person, pre-action lines. Grammar allows [a-zA-Z0-9 .,!?'-], 4-80 chars; at most ten words.
const LINES = {
  opening: ['Opening shot, finding the range.', 'Testing the distance first.', 'Warming up the cannon!', 'Here comes my first shot!', 'Let me feel out the range.', 'A friendly hello from my cannon!'],
  short: ['That fell short, adding power.', 'A little more power this time.', 'More oomph coming right up!', 'Reaching a bit farther now.', 'Pushing the power up a notch.', 'Not far enough, so more power.'],
  long: ['Too far, easing off the power.', 'A softer shot this time.', 'Pulling the power down a bit.', 'Overshot it, dialing back.', 'Less oomph this time!', 'Bringing it in a little shorter.'],
  bracket: ['Splitting the difference now.', 'Somewhere between my last two shots.', 'Zeroing in between short and long.', 'Right in the middle this time.', 'Narrowing it down!'],
  repeat: ['That worked, same again!', 'Sticking with what works.', 'Same aim, one more time!', 'Why change a good shot?'],
  graze: ['Close! Tiny adjustment now.', 'So close, a small tweak.', 'Almost there, fine tuning.'],
  angle: ['Trying a new angle.', 'Time for a different angle.', 'Changing my angle this time.', 'A fresh angle might work.'],
  targetMoved: ['You moved, so I am adjusting.', 'New position, new aim.', 'Chasing you down!', 'You cannot hide from me!'],
  selfMoved: ['Finding the range from here.', 'New spot, fresh aim.', 'Settling in for a shot.', 'Let us try from here.'],
  dodgeLeft: ['Rolling left out of the way!', 'Scooting left to dodge!', 'Sliding left, catch me if you can!', 'A quick roll to the left!'],
  dodgeRight: ['Rolling right out of the way!', 'Backing off to the right!', 'Sliding right, catch me if you can!', 'A quick roll to the right!'],
  lowHealth: ['Too close for comfort, moving!', 'I need some breathing room!', 'Time to get out of here!'],
};
const pick = (r, list) => list[Math.floor(r() * list.length)];

function teacher(o, style, r) {
  const last = o.recentActions.at(-1), justMoved = last?.call?.name === 'move';
  const canLeft = o.movement.left >= 20, canRight = o.movement.right >= 20;
  // A dodge is only justified by a hit at this exact spot, from where the player still is.
  const freshHit = o.incomingShot?.damage > 0 && o.incomingShot.targetX === o.yourX && o.incomingShot.shooterX === o.targetX;
  if (freshHit && !justMoved && (canLeft || canRight)) {
    const direction = canRight && (!canLeft || r() < style.preferRight) ? 'right' : 'left';
    const distance = clamp(20 + Math.floor(r() * 41), 10, Math.min(100, direction === 'left' ? o.movement.left : o.movement.right));
    const reply = o.yourHealth <= 35 && r() < .5 ? pick(r, LINES.lowHealth) : pick(r, direction === 'left' ? LINES.dodgeLeft : LINES.dodgeRight);
    return { plan: { name: 'move', arguments: { direction, distance }, reply }, category: 'dodge' };
  }
  const shots = [...o.recentActions.filter(h => h.call?.name === 'fire').map(h => ({ ...h, ...h.call.arguments })), ...(o.lastShot ? [o.lastShot] : [])]
    .filter(s => Number.isFinite(s.miss));
  const here = shots.filter(s => s.shooterX === o.yourX && s.targetX === o.targetX && (s.wind ?? o.wind) === o.wind);
  const distance = o.targetDistance;
  let angle, power, category;
  const hit = here.find(s => s.hit);
  if (hit) { angle = hit.angle; power = hit.power; category = 'repeat'; }
  else if (here.length) {
    angle = here.at(-1).angle;
    if (here.filter(s => s.angle === angle).length >= style.patience && r() < .6) {
      // Several misses at one angle: switch angle, re-estimate power for the new arc.
      angle = clamp(angle + (r() < .5 ? -10 : 10), 25, 65); power = Math.round(34 + .062 * distance); category = 'angle';
    } else {
      const sameAngle = here.filter(s => s.angle === angle);
      const shorts = sameAngle.filter(s => s.miss < 0), longs = sameAngle.filter(s => s.miss > 0);
      const nearest = list => list.reduce((a, b) => (Math.abs(b.miss) < Math.abs(a.miss) ? b : a));
      if (shorts.length && longs.length) {
        const s = nearest(shorts), l = nearest(longs);
        power = Math.round(s.power + (l.power - s.power) * (-s.miss) / (l.miss - s.miss)); category = 'bracket';
      } else {
        const n = nearest(sameAngle), step = clamp(Math.round(Math.abs(n.miss) * style.k), n.miss >= 100 ? 8 : 1, 15);
        power = n.power + (n.miss < 0 ? step : -step);
        category = n.damage > 0 ? 'graze' : n.miss < 0 ? 'short' : 'long';
      }
    }
  } else if (o.lastShot && Number.isFinite(o.lastShot.miss)) {
    // Positions changed since the last shot: scale its power by the change in distance.
    const before = Math.abs(o.lastShot.targetX - o.lastShot.shooterX);
    angle = o.lastShot.angle; power = Math.round(o.lastShot.power + (distance - before) * .062);
    category = o.lastShot.shooterX !== o.yourX ? 'selfMoved' : 'targetMoved';
  } else {
    angle = style.angle;
    const headwind = o.targetDirection === 'left' ? o.wind : -o.wind;
    power = Math.round(34 + .062 * distance + o.targetHeightDifference * .03 + headwind + (r() * 2 - 1) * style.noise);
    category = justMoved ? 'selfMoved' : 'opening';
  }
  power = clamp(power, 1, 100);
  const bump = category === 'long' ? -1 : 1;
  for (let i = 0; o.knownFailedShots.some(s => s.angle === angle && s.power === power) && i < 20; i++) power = clamp(power + bump, 1, 100);
  return { plan: { name: 'fire', arguments: { angle, power }, reply: pick(r, LINES[category]) }, category };
}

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
