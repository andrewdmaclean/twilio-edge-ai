// The adventure's Needle tools. Needle turns what the player says into one of these calls; the game
// (functions/lib/game.private.js) applies it and returns a plain fact; SmolLM2 narrates that fact.

const definitions = {
  look: {
    description: 'Look at, inspect, examine, read or search something in the game, or look around the room.',
    inputSchema: {
      type: 'object',
      properties: { thing: { type: 'string', minLength: 1, maxLength: 40, description: 'The object to look at, copied word for word, e.g. "desk"; "room" for looking around' } },
      required: ['thing'],
    },
  },
  take: {
    description: 'Take, grab, collect, pick up or eat an item in the game. Taking the sandwich eats it.',
    inputSchema: {
      type: 'object',
      properties: { item: { type: 'string', minLength: 1, maxLength: 40, description: 'The item to take, copied word for word, e.g. "key"' } },
      required: ['item'],
    },
  },
  use: {
    description: 'Use an item on a target in the game, like a key on a door or a chair on a fridge. Also unlocking, opening or climbing.',
    inputSchema: {
      type: 'object',
      properties: {
        item: { type: 'string', minLength: 1, maxLength: 40, description: 'The object moved or used: key, chair, broom. Copy it from the request. For push the chair against the fridge, copy chair.' },
        target: { type: 'string', minLength: 1, maxLength: 40, description: 'The destination or object acted ON, not the item moved. In "push the chair against the fridge", copy "fridge". In "unlock the door", copy "door"' },
      },
      required: ['target'],
    },
  },
  help: {
    description: 'Ask for a hint, help with the puzzle, or your inventory.',
    inputSchema: { type: 'object', properties: {} },
  },
  restart: {
    description: 'Restart the game only when the player explicitly asks to restart, reset, start over or play again. Never for thanks, greetings, or opening a door.',
    inputSchema: { type: 'object', properties: {} },
  },
};

const NEEDLE_TOOLS = Object.keys(definitions);

// Behaviour instructions in the style of Needle's own reference suites.
const SYSTEM =
  'This is a text adventure. Copy object and item names verbatim from the player; never rephrase them. ' +
  'Map each explicit game action to exactly one declared call. Do not guess missing values. ' +
  'Route questions requesting inspection to look and requests for hints or inventory to help. Greetings and unrelated chit-chat return no call. Negated actions return no call.';

// The engine's raw schema format: [{ name, description, parameters, triggers }]. Triggers are
// Needle's own routing hints; the engine applies them.
function rawTools(names = NEEDLE_TOOLS) {
  return names.map((name) => {
    const d = definitions[name];
    return { name, description: d.description, parameters: d.inputSchema, ...(d.triggers ? { triggers: d.triggers } : {}) };
  });
}

// Apply a confidence floor and schema validation, without keyword or regex routing.
const MIN_CONFIDENCE = 0.3;

// Player text -> one game call, or null when Needle finds no action. Values the player never said
// (Needle's `ungrounded` list) are dropped: a required one drops the call, an optional one is removed.
function plan(text, needle) {
  const r = needle.complete(text);
  const ungrounded = (r.validation?.ungrounded || []).map((f) => f.split('.'));
  const confidence = r.confidence ?? 0;
  for (const c of r.function_calls || []) {
    const def = definitions[c.name];
    if (!def) continue;
    if (confidence < MIN_CONFIDENCE) continue;
    const args = { ...c.arguments };
    if (c.arguments != null && (typeof c.arguments !== 'object' || Array.isArray(c.arguments))) continue;
    const required = new Set(def.inputSchema.required || []);
    const bad = ungrounded.filter(([tool]) => tool === c.name).map(([, field]) => field);
    if (bad.some((f) => required.has(f))) continue;
    for (const f of bad) delete args[f];
    if (Object.keys(args).some((k) => !Object.hasOwn(def.inputSchema.properties, k))) continue;
    if ([...required].some((k) => typeof args[k] !== 'string' || !args[k].trim())) continue;
    if (Object.values(args).some((v) => typeof v !== 'string' || !v.trim() || v.length > 40)) continue;
    return { call: { name: c.name, arguments: args }, confidence };
  }
  return { call: null, confidence, proposed: r.function_calls?.[0]?.name || null };
}

// The game owns facts; the model supplies only a brief inner thought.
function narrationPrompt(fact) {
  return {
    system: 'You are a hungry office raccoon. Write only one funny first-person inner thought, 8 to 15 words. React to the fact. Do not describe actions, change events, or give instructions.',
    examples: [
      ['Fact: You fish the key out of the coat pocket.', 'I consider this an unpaid internship in locksmithing.'],
    ],
    user: `Fact: ${fact}`,
  };
}

// Shows the audience what Needle extracted, e.g. 🪡 use(item="key", target="kitchen door").
function describeCall(call) {
  if (!call) return '🪡 (no action)';
  const args = Object.entries(call.arguments || {}).map(([k, v]) => `${k}="${v}"`).join(', ');
  return `🪡 ${call.name}(${args})`;
}

// SmolLM2 is small enough to garble a line or drift off the facts, so the game's own fact is used
// separately; omit thoughts that are empty, repetitive, unkind, or introduce known game objects.
// This heuristic is not a semantic guarantee; the authoritative fact is always printed.
const UNKIND = /\b(stupid|idiot|dumb|moron|loser|ugly|hate|kill|die|dead|suicide|worthless|shut up|gross|disgusting)\b/i;
const GAME_NOUNS = ['desk', 'note', 'chair', 'coat', 'pocket', 'key', 'door', 'kitchen', 'fridge', 'sandwich', 'broom', 'drawer'];

function narrationOrFact(fact, narration) {
  const text = String(narration || '').trim();
  const words = text.split(/\s+/).filter(Boolean);
  const garbled = words.length < 4 || /(\b\w+\b)(\s+\1\b){2,}/i.test(text);
  const drift = GAME_NOUNS.some((n) => new RegExp(`\\b${n}`, 'i').test(text) && !new RegExp(`\\b${n}`, 'i').test(fact));
  if (!text || garbled || words.length > 20 || drift || UNKIND.test(text)) return { text: '', usedFact: true };
  return { text, usedFact: false };
}

function formatReply(result, narration, call, { debug = false } = {}) {
  const thought = narrationOrFact(result.fact, narration);
  return [result.fact, thought.text ? `🦝 ${thought.text}` : '', ...result.hints.map((h) => `Hint: ${h}`), debug ? describeCall(call) : ''].filter(Boolean).join('\n');
}

module.exports = { formatReply, definitions, rawTools, NEEDLE_TOOLS, SYSTEM, MIN_CONFIDENCE, plan, narrationPrompt, describeCall, narrationOrFact };
