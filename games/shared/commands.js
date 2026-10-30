// Before and after the model: tidy the player's message, then check the model's tool call against the tool
// definitions. The model decides WHAT the player meant; this code only enforces the rules of the game.

const UNITS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve',
  'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };

/** Lowercase, and spelled-out numbers ("sixty seven", "one hundred") to digits, as Twilio speech mostly sends. */
function normalize(text) {
  const words = text.toLowerCase().split(/(\s+)/);
  const out = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i].replace(/[^a-z]/g, '');
    const tail = words[i].slice(words[i].search(/[a-z]/) + w.length); // trailing punctuation, e.g. "seven,"
    let n = null;
    if (w in TENS) {
      n = TENS[w];
      const next = (words[i + 2] || '').replace(/[^a-z]/g, '');
      const u = UNITS.indexOf(next);
      if (u > 0 && u < 10) { n += u; i += 2; out.push(String(n) + (words[i].slice(words[i].search(/[a-z]/) + next.length))); continue; }
    } else if (UNITS.includes(w)) {
      n = UNITS.indexOf(w);
      if ((words[i + 2] || '').replace(/[^a-z]/g, '') === 'hundred') { i += 2; n *= 100; out.push(String(n) + words[i].replace(/[a-z]/g, '')); continue; }
    }
    out.push(n === null || w !== words[i].replace(/[^a-z]/g, '') ? words[i] : String(n) + tail);
  }
  return out.join('');
}

/**
 * Check a parsed call {name, arguments} against the tools. Returns one of:
 *   { kind: 'call', call }          - valid, run it
 *   { kind: 'ask', question }       - a value is missing (null) or out of range; ask the player
 *   { kind: 'none' }                - not a command
 */
function check(call, tools) {
  if (!call || call.name === 'not_a_command') return { kind: 'none' };
  if (call.name === 'ask_player') return { kind: 'ask', question: call.arguments?.question || 'Can you say that again?' };
  const tool = tools.find((t) => t.function.name === call.name);
  if (!tool) return { kind: 'none' };
  const props = tool.function.parameters.properties || {};
  const required = tool.function.parameters.required || [];
  for (const name of Object.keys(props)) {
    const v = call.arguments?.[name];
    const spec = props[name];
    if ((v === null || v === undefined) && !required.includes(name)) continue;
    if (v === null || v === undefined) return { kind: 'ask', question: name === 'distance' ? 'How far?' : `What ${name}?` };
    if (spec.type === 'integer' && (!Number.isInteger(v) || v < spec.minimum || v > spec.maximum)) {
      return { kind: 'ask', question: `${name[0].toUpperCase()}${name.slice(1)} must be ${spec.minimum} to ${spec.maximum}. What ${name}?` };
    }
    if (spec.type === 'string' && typeof v !== 'string') return { kind: 'ask', question: `What ${name}?` };
    if (spec.enum && !spec.enum.includes(v)) return { kind: 'ask', question: `Which ${name}?` };
  }
  return { kind: 'call', call };
}

// Values a model may use without a matching number in the player's words: the documented vague sizes
// ("a bit more power" = +5, "a few cells" = 3) and "unchanged" (0). Anything else must be said explicitly.
const VAGUE = { adjust_shot: [0, 2, 5, 15, -2, -5, -15], adjust: [1] };
const vagueAllowed = (call, key, value) => (call.name === 'adjust_shot' && /_change$/.test(key) && VAGUE.adjust_shot.includes(value))
  || (call.name === 'adjust' && key === 'distance' && VAGUE.adjust.includes(value));

// Plain-English summary of what the model understood, for the "AI understood" panel. "?" marks a value not said.
function describe(call) {
  if (!call) return 'No command understood.';
  const a = call.arguments || {}, v = (x) => (x == null ? '?' : x), cells = a.distance ?? 1, signed = (n) => (n > 0 ? `+${n}` : String(n));
  const run = a.then_run ? ', then run the machine' : '';
  switch (call.name) {
    case 'fire': return `Fire · angle ${v(a.angle)}° · power ${v(a.power)}`;
    case 'move': return `Move ${v(a.direction)} ${v(a.distance)} px`;
    case 'adjust_shot': return 'Last shot again · ' + ([a.angle_change ? `angle ${signed(a.angle_change)}°` : '', a.power_change ? `power ${signed(a.power_change)}` : ''].filter(Boolean).join(' · ') || 'unchanged');
    case 'repeat_shot': return 'Repeat the last shot';
    case 'reverse_move': return 'Reverse the last move';
    case 'undo': return 'Undo the last change';
    case 'new_match': return 'Start a new match';
    case 'place': return `Place the ${v(a.part)} ${v(a.relation)} the ${v(a.anchor)}${run}`;
    case 'adjust': return `Move the ${v(a.part)} ${v(a.direction)} ${cells} cell${cells === 1 ? '' : 's'}${run}`;
    case 'remove': return `Remove the ${v(a.part)}${run}`;
    case 'run': return 'Run the machine';
    case 'ask_player': return `Needs more: ${String(a.question || '').slice(0, 150)}`;
    case 'not_a_command': return 'Not a game command';
    default: return String(call.name).slice(0, 60);
  }
}

module.exports = { normalize, check, describe, VAGUE, vagueAllowed };
