// "Raccoon vs. the Office Kitchen": a tiny text adventure. All rules live here; Needle only turns
// the player's words into look/take/use calls, and SmolLM2 only narrates the fact this returns.
// State is a small JSON object the caller persists (a Twilio cookie, per phone number or call).

const INTRO =
  'You are a raccoon in an empty office at night. A sandwich waits behind the locked kitchen door. ' +
  'You see a desk, a rolling chair and a coat. What do you do?';

const WIN = 'You climb the chair, grab the sandwich and eat it in three triumphant bites. You win! 🦝🥪';

// Every name the player might use for each object.
const ALIASES = {
  desk: ['desk', 'table', 'drawer'],
  note: ['note', 'sticky note', 'post-it', 'post it', 'paper'],
  chair: ['chair', 'office chair', 'stool'],
  coat: ['coat', 'jacket', 'pocket', 'coat pocket'],
  key: ['key', 'keys', 'spare key'],
  door: ['door', 'kitchen door', 'lock'],
  kitchen: ['kitchen'],
  broom: ['broom', 'brush', 'sweeping brush'],
  fridge: ['fridge', 'refrigerator', 'freezer'],
  sandwich: ['sandwich', 'snack', 'food', 'lunch'],
  room: ['room', 'office', 'around', 'surroundings', 'here'],
};

function canonical(word) {
  const w = String(word || '').toLowerCase().replace(/^(the|a|an|my|that|this)\s+/, '').trim();
  for (const [id, names] of Object.entries(ALIASES)) {
    if (names.includes(w)) return id;
  }
  for (const [id, names] of Object.entries(ALIASES)) {
    if (names.some((n) => w.includes(n))) return id;
  }
  return null;
}

function newState() {
  return { inv: [], seen: [], door: 'locked', chairAt: 'desk', sandwichAt: 'fridge', failures: 0, won: false };
}

const has = (s, item) => s.inv.includes(item);
const saw = (s, thing) => s.seen.includes(thing);
const inKitchen = (s) => s.door === 'open';

// Suggested next moves, so players (and voice callers) always know what they can try.
function hints(s) {
  if (s.won) return ['restart'];
  const out = [];
  if (!saw(s, 'desk')) out.push('look at the desk');
  if (!saw(s, 'coat')) out.push('look at the coat');
  if (saw(s, 'coat') && !has(s, 'key')) out.push('take the key');
  if (has(s, 'key') && s.door === 'locked') out.push('use the key on the kitchen door');
  if (inKitchen(s) && !saw(s, 'fridge')) out.push('look at the fridge');
  if (saw(s, 'fridge') && !has(s, 'chair') && s.chairAt === 'desk') out.push('take the chair');
  if (has(s, 'chair')) out.push('use the chair on the fridge');
  if (s.chairAt === 'fridge') out.push('take the sandwich');
  return out.slice(0, 2);
}

function look(s, thing) {
  const id = canonical(thing);
  if (id && (!['fridge', 'kitchen', 'broom'].includes(id) || inKitchen(s))) s.seen = [...new Set([...s.seen, id])];
  switch (id) {
    case 'room':
      return inKitchen(s)
        ? (s.sandwichAt === 'floor' ? 'The sandwich lies on the kitchen floor beside a tall fridge and a broom.' : 'The kitchen has a tall fridge with a sandwich on top. A long broom leans nearby.')
        : 'An empty office: a desk with a chair, a coat on a hook, and a locked kitchen door.';
    case 'desk':
      return s.chairAt === 'desk'
        ? 'The desk has a sticky note that says "spare key in coat" and a rolling chair beside it.'
        : 'The desk has a sticky note that says "spare key in coat".';
    case 'note':
      return 'The sticky note says "spare key in coat".';
    case 'chair':
      return s.chairAt === 'fridge' ? 'The chair is pushed up against the fridge.' : 'A rolling office chair. Good for climbing.';
    case 'coat':
      return has(s, 'key') ? 'The coat pocket is empty now.' : 'A coat hangs on a hook. Something jingles in the pocket: a key!';
    case 'key':
      return has(s, 'key') ? 'A small brass key, safely in your paws.' : saw(s, 'coat') ? 'A small brass key in the coat pocket.' : "You don't see a key yet.";
    case 'door':
      return s.door === 'open' ? 'The kitchen door is wide open.' : 'The kitchen door is locked. It has a small keyhole.';
    case 'broom':
      return inKitchen(s) ? 'A long broom leans against the fridge. Excellent reach. Questionable hygiene.' : 'You cannot see inside the locked kitchen.';
    case 'kitchen':
    case 'fridge':
      if (!inKitchen(s)) return 'The kitchen door is locked, so you cannot see inside.';
      s.seen = [...new Set([...s.seen, 'fridge'])];
      return s.sandwichAt === 'floor' ? 'The sandwich lies on the floor beside the fridge. A broom leans nearby.' : 'A sandwich sits on top of a tall fridge. A long broom leans beside it.';
    case 'sandwich':
      return inKitchen(s) ? (s.sandwichAt === 'floor' ? 'The sandwich lies on the floor. Still technically lunch.' : 'A perfect sandwich on top of the fridge. Too high to reach.') : 'You can smell the sandwich behind the locked kitchen door.';
    default:
      return `You look at the ${thing}, but it is not very interesting.`;
  }
}

function take(s, item) {
  const id = canonical(item);
  switch (id) {
    case 'key':
      if (has(s, 'key')) return 'You already have the key.';
      if (!saw(s, 'coat')) return "You don't see a key yet. Maybe look around?";
      s.inv.push('key');
      return 'You fish the key out of the coat pocket.';
    case 'chair':
      if (s.chairAt === 'fridge') return 'The chair is already next to the fridge.';
      if (has(s, 'chair')) return 'You are already dragging the chair.';
      s.inv.push('chair');
      return 'You grab the rolling chair and drag it along behind you.';
    case 'broom':
      if (!inKitchen(s)) return 'The broom is inside the locked kitchen.';
      if (has(s, 'broom')) return 'You already have the broom.';
      s.inv.push('broom');
      return 'You take the long broom. A majestic utensil.';
    case 'note':
      if (!has(s, 'note')) s.inv.push('note');
      return 'You take the sticky note. It still says "spare key in coat".';
    case 'sandwich':
      if (!inKitchen(s)) return 'The sandwich is behind the locked kitchen door.';
      if (s.sandwichAt !== 'floor' && s.chairAt !== 'fridge') return 'You jump, but the sandwich on top of the fridge is too high.';
      s.won = true;
      return s.sandwichAt === 'floor' ? 'You scoop up the fallen sandwich and eat it. A crunchy victory. You win! 🦝🥪' : WIN;
    case 'coat':
    case 'desk':
    case 'door':
    case 'fridge':
      return `The ${item} is far too heavy for a raccoon.`;
    default:
      return `There is no ${item} you can take.`;
  }
}

function use(s, item, target) {
  const t = canonical(target);
  // "unlock the door" / "climb the fridge" name only the target; infer the obvious item.
  let i = canonical(item);
  if (!i && (t === 'door' || t === 'kitchen')) i = 'key';
  if (!i && (t === 'fridge' || t === 'sandwich')) i = 'chair';
  if (i === 'key' && (t === 'door' || t === 'kitchen' || t === null)) {
    if (!has(s, 'key')) return "You don't have a key.";
    if (s.door === 'open') return 'The kitchen door is already open.';
    s.door = 'open';
    return 'The key turns and the kitchen door swings open. Inside, the sandwich sits on top of a tall fridge.';
  }
  if (i === 'chair' && (t === 'fridge' || t === 'sandwich' || t === 'kitchen' || t === null)) {
    if (s.chairAt === 'fridge') return 'The chair is already by the fridge.';
    if (!inKitchen(s)) return 'The kitchen door is locked, so you cannot get the chair to the fridge.';
    s.inv = s.inv.filter((x) => x !== 'chair');
    s.chairAt = 'fridge';
    return 'You push the chair against the fridge. The sandwich is finally within reach.';
  }
  if (i === 'broom' && (t === 'sandwich' || t === 'fridge')) {
    if (!inKitchen(s)) return 'The broom is inside the locked kitchen.';
    if (s.sandwichAt === 'floor') return 'The sandwich is already on the floor.';
    s.sandwichAt = 'floor';
    return 'You nudge the sandwich off the fridge with the broom. It lands on the floor. Five-second rule!';
  }
  if (i === 'key' && t === 'sandwich' && has(s, 'key')) return 'The sandwich has no keyhole. Security through mayonnaise.';
  if (!i || !has(s, i)) return `You don't have ${item ? `the ${item}` : 'anything to use'}.`;
  return `Using the ${item} on the ${target || 'air'} does nothing.`;
}

// Applies one Needle call to the state. Returns { fact, hints, won }.
function act(state, call) {
  const s = state || newState();
  if (s.won && call?.name !== 'restart') return { fact: 'You already ate the sandwich. Text "restart" to play again.', hints: ['restart'], won: true, state: s };
  const before = JSON.stringify([s.inv, s.seen, s.door, s.chairAt, s.sandwichAt]);
  let fact;
  switch (call?.name) {
    case 'look':
      fact = look(s, call.arguments.thing);
      break;
    case 'take':
      fact = take(s, call.arguments.item);
      break;
    case 'use':
      fact = use(s, call.arguments.item, call.arguments.target);
      break;
    case 'help':
      fact = 'Your paws contain: ' + (s.inv.join(', ') || 'nothing') + '. Look, take, or use an object. There may be more than one way to reach lunch.';
      break;
    case 'restart':
      Object.assign(s, newState());
      fact = INTRO;
      break;
    default:
      fact = "The raccoon tilts its head, unsure what that means. Try looking at or taking something.";
  }
  const changed = before !== JSON.stringify([s.inv, s.seen, s.door, s.chairAt, s.sandwichAt]);
  s.failures = changed || call?.name === 'restart' ? 0 : (s.failures || 0) + 1;
  const clue = s.door === 'locked' ? (has(s, 'key') ? 'That key might fit the kitchen lock.' : 'Someone may have left a clue on the desk.') : s.sandwichAt === 'floor' || s.chairAt === 'fridge' ? 'Lunch is within reach.' : 'You need more height—or something with a long reach.';
  return { fact, hints: !s.won && (call?.name === 'help' || s.failures >= 2) ? [clue] : [], won: s.won, state: s };
}

// Cookie-safe (de)serialisation.
const encode = (s) => Buffer.from(JSON.stringify(s)).toString('base64url');
function decode(str) {
  try {
    const s = JSON.parse(Buffer.from(String(str), 'base64url').toString('utf8'));
    if (!s || !Array.isArray(s.inv) || !Array.isArray(s.seen) || !['locked', 'open'].includes(s.door) || !['desk', 'fridge'].includes(s.chairAt) || typeof s.won !== 'boolean') return null;
    if (![...s.inv, ...s.seen].every((x) => typeof x === 'string' && Object.hasOwn(ALIASES, x))) return null;
    return { ...newState(), ...s, sandwichAt: s.sandwichAt === 'floor' ? 'floor' : 'fridge', failures: Number.isSafeInteger(s.failures) && s.failures >= 0 ? s.failures : 0 };
  } catch {
    return null;
  }
}

module.exports = { INTRO, newState, act, hints, canonical, encode, decode };
