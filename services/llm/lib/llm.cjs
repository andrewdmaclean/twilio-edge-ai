// The model side of twilio-llm: a setup (system prompt, output shape, examples, reply template) becomes chat
// messages and a grammar; guided decoding (scripts/guided-decode.cjs) produces the output; code checks it and fills
// the reply template. Pure: talks to llama-server only through the `post(route, body)` function it is given.
const { guidedComplete } = require('../../../scripts/guided-decode.cjs');
const { MODELS, DEFAULT_MODEL } = require('./models.cjs');

// ---- Presets ----------------------------------------------------------------------------------------------------
// Superhero is measured in experiments/system-prompt-bench (base Granite 350M, 90% of fields right with grounding).
const PRESETS = {
  superhero: {
    name: 'Superhero origin story',
    system: 'People tell you about themselves and you find their superhero ingredients. job is what they do (a few words, as they said it); '
      + 'food is a food or drink they love; nemesis is something they hate or fear. Use null for anything they did not mention.',
    mode: 'json',
    fields: [{ name: 'job', type: 'text' }, { name: 'food', type: 'text' }, { name: 'nemesis', type: 'text' }],
    grounded: true,
    template: 'Behold CAPTAIN {food:upper?MYSTERY}![ {job:title} by day, hero by night.][ Sworn enemy: {nemesis:title}.]',
    examples: [["I'm a teacher, I live on coffee and I can't stand traffic", { job: 'teacher', food: 'coffee', nemesis: 'traffic' }],
      ['I love pancakes', { job: null, food: 'pancakes', nemesis: null }]],
    greeting: 'Welcome to the superhero lab! Tell me what you do, a food you love, and something you hate.',
    temperature: 0, maxTokens: 60,
    tries: ['nurse here! pizza is life. alarm clocks are evil', 'I teach yoga and I am scared of geese', 'software engineer, obsessed with sushi, terrified of spiders'],
  },
  'lead-capture': {
    name: 'Lead capture',
    system: 'You extract sales leads from messages. name: the person\'s first name. company: the company name. budget: dollars as a whole number (20k = 20000). '
      + 'timeline: this_month (this month, ASAP), this_quarter, this_year, or unknown. Use null for anything not mentioned.',
    mode: 'json',
    fields: [{ name: 'name', type: 'text' }, { name: 'company', type: 'text' }, { name: 'budget', type: 'number' },
      { name: 'timeline', type: 'choice', choices: ['this_month', 'this_quarter', 'this_year', 'unknown'] }],
    grounded: true,
    template: 'Thanks[ {name}]! We have noted[ {company}][, budget ${budget}]. Someone will be in touch.',
    examples: [['Tom from Redwood Labs, we can spend 8k and want this done this year', { name: 'Tom', company: 'Redwood Labs', budget: 8000, timeline: 'this_year' }],
      ['just looking around, thanks', { name: null, company: null, budget: null, timeline: 'unknown' }]],
    greeting: 'Thanks for calling. Tell me your name, your company, and what you are looking for.',
    temperature: 0, maxTokens: 70,
    tries: ['Hi, Priya from Northwind here, we have about $20k and want to launch this quarter', 'Jorge at Tidewater Logistics, budget is 12 thousand, need it ASAP', 'just browsing'],
  },
  blank: {
    name: 'Blank (text reply)',
    system: 'You are a friendly assistant. Reply in one short sentence.',
    mode: 'text', fields: [], grounded: false, template: '', examples: [],
    greeting: 'Hi! Say something and I will reply.', temperature: 0, maxTokens: 40,
    tries: ['What should I name my goldfish?', 'Give me a one-line pep talk for Monday'],
  },
};
const DEFAULT = { preset: 'superhero', model: DEFAULT_MODEL, ...PRESETS.superhero };

// ---- Validation -------------------------------------------------------------------------------------------------
// Reply length in tokens. On Twilio the model writes ~6-7 tokens/s and a turn has 7 s, so a text reply (every token
// written by the model) fits ~40; JSON costs far fewer model steps per token (code writes the brackets and names).
// setupChars: a setup (system prompt, field list, examples) must fit what one Function copy caches, ~800 tokens or
// about 3,200 characters of English (the 1,024-token slot also holds the message and the reply).
const LIMITS = { system: 2000, template: 300, greeting: 200, fields: 6, choices: 8, examples: 4, input: 300, textTokens: 40, jsonTokens: 80, setupChars: 3200 };
const NAME = /^[a-z][a-z0-9_]{0,24}$/, SAFE = /^[^"\\\n]{1,30}$/;
function validateConfig(c) {
  const fail = m => { throw new Error(m); };
  if (!c || typeof c !== 'object') fail('Setup must be an object.');
  if (typeof c.system !== 'string' || !c.system.trim() || c.system.length > LIMITS.system) fail(`System prompt must be 1-${LIMITS.system} characters (about 300 words).`);
  if (!['json', 'text'].includes(c.mode)) fail('Output must be json or text.');
  const fields = c.mode === 'json' ? c.fields : [];
  if (c.mode === 'json') {
    if (!Array.isArray(fields) || !fields.length || fields.length > LIMITS.fields) fail(`JSON output needs 1-${LIMITS.fields} fields.`);
    const seen = new Set();
    for (const f of fields) {
      if (!NAME.test(f?.name || '') || seen.has(f.name)) fail(`Field names must be unique lowercase words (a-z, 0-9, _): ${f?.name}`);
      seen.add(f.name);
      if (!['text', 'number', 'boolean', 'choice'].includes(f.type)) fail(`Field ${f.name}: type must be text, number, boolean or choice.`);
      if (f.type === 'choice' && (!Array.isArray(f.choices) || f.choices.length < 2 || f.choices.length > LIMITS.choices || !f.choices.every(x => SAFE.test(x))))
        fail(`Field ${f.name}: 2-${LIMITS.choices} choices of up to 30 characters, no quotes.`);
    }
  }
  const template = c.mode === 'json' ? String(c.template || '') : '';
  if (template.length > LIMITS.template) fail(`Reply template must be at most ${LIMITS.template} characters.`);
  const examples = Array.isArray(c.examples) ? c.examples : [];
  if (examples.length > LIMITS.examples) fail(`At most ${LIMITS.examples} examples.`);
  for (const ex of examples) {
    if (!Array.isArray(ex) || typeof ex[0] !== 'string' || !ex[0].trim() || ex[0].length > 200) fail('Each example needs an input of 1-200 characters.');
    if (c.mode === 'text' && (typeof ex[1] !== 'string' || !ex[1].trim())) fail(`Example "${ex[0].slice(0, 40)}": add the reply the model should give, or remove the example.`);
    if (c.mode === 'json' && !matchesFields(ex[1], fields)) fail(`Example "${ex[0].slice(0, 40)}": the output does not match the fields.`);
  }
  const cap = c.mode === 'text' ? LIMITS.textTokens : LIMITS.jsonTokens;
  const size = c.system.length + (c.mode === 'json' ? describeFields(fields).length : 0) + JSON.stringify(examples).length;
  if (size > LIMITS.setupChars) fail(`The setup is too long for a Function: about ${Math.round(size / 4)} of ${LIMITS.setupChars / 4} tokens. Shorten the system prompt or the examples.`);
  const num = (v, lo, hi, d) => (Number.isFinite(Number(v)) ? Math.min(hi, Math.max(lo, Number(v))) : d);
  return { preset: typeof c.preset === 'string' ? c.preset.slice(0, 40) : 'custom', name: String(c.name || 'Custom').slice(0, 60), system: c.system.trim(), mode: c.mode,
    fields: fields.map(f => ({ name: f.name, type: f.type, ...(f.type === 'choice' ? { choices: [...f.choices] } : {}) })), grounded: Boolean(c.grounded) && c.mode === 'json',
    template, examples: examples.map(([i, o]) => [i.trim(), o]), greeting: String(c.greeting || DEFAULT.greeting).slice(0, LIMITS.greeting),
    temperature: num(c.temperature, 0, 1, 0), maxTokens: Math.round(num(c.maxTokens, 10, cap, Math.min(60, cap))), model: MODELS[c.model] ? c.model : DEFAULT_MODEL };
}
function matchesFields(obj, fields) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false;
  return fields.every(f => {
    const v = obj[f.name];
    if (v === null || v === undefined) return true;
    return f.type === 'text' ? typeof v === 'string' && !/["\\\n]/.test(v) : f.type === 'number' ? Number.isInteger(v)
      : f.type === 'boolean' ? typeof v === 'boolean' : f.choices.includes(v);
  }) && Object.keys(obj).every(k => fields.some(f => f.name === k));
}

// ---- Output shape -> grammar ------------------------------------------------------------------------------------
// Compact JSON in field order (the examples are written the same way), every field nullable.
function fieldsGrammar(fields) {
  const lit = s => JSON.stringify(s);
  const value = f => f.type === 'text' ? '(text | "null")' : f.type === 'number' ? '(number | "null")' : f.type === 'boolean' ? '("true" | "false" | "null")'
    : `(${f.choices.map(c => lit(JSON.stringify(c))).join(' | ')} | "null")`;
  const body = fields.map((f, i) => `${lit(`${i ? ',' : '{'}${JSON.stringify(f.name)}:`)} ${value(f)}`).join(' ');
  return [`root ::= ${body} "}"`, 'text ::= "\\"" [^"\\\\\\n]{0,60} "\\""', 'number ::= "-"? [0-9]{1,9}'].join('\n');
}
const TEXT_GRAMMAR = 'root ::= [^\\n]{1,240}';
// An OpenAI response_format json_schema (flat object) -> fields. Throws for shapes this model cannot be held to.
function schemaToFields(schema) {
  if (schema?.type !== 'object' || !schema.properties || typeof schema.properties !== 'object') throw new Error('json_schema must be an object with properties.');
  const fields = Object.entries(schema.properties).map(([name, p]) => {
    const types = [].concat(p?.type || []).filter(t => t !== 'null');
    if (!NAME.test(name)) throw new Error(`Property names must be lowercase words: ${name}`);
    if (Array.isArray(p?.enum)) return { name, type: 'choice', choices: p.enum.filter(x => x !== null).map(String) };
    if (types[0] === 'string') return { name, type: 'text' };
    if (types[0] === 'integer' || types[0] === 'number') return { name, type: 'number' };
    if (types[0] === 'boolean') return { name, type: 'boolean' };
    throw new Error(`Property ${name}: only string, number, integer, boolean and enum are supported.`);
  });
  if (!fields.length || fields.length > LIMITS.fields) throw new Error(`json_schema needs 1-${LIMITS.fields} properties.`);
  return fields;
}

// ---- Prompt, grounding, reply -----------------------------------------------------------------------------------
function describeFields(fields) {
  return 'Reply only with JSON with these fields, in this order: ' + fields.map(f => `${f.name} (${f.type === 'choice' ? 'one of ' + f.choices.join(', ') : f.type}, or null)`).join('; ') + '.';
}
function setupMessages(c, input) {
  const system = c.mode === 'json' ? `${c.system}\n${describeFields(c.fields)}` : c.system;
  const shot = o => (c.mode === 'json' ? JSON.stringify(Object.fromEntries(c.fields.map(f => [f.name, o[f.name] ?? null]))) : o);
  return [{ role: 'system', content: system }, ...c.examples.flatMap(([i, o]) => [{ role: 'user', content: i }, { role: 'assistant', content: shot(o) }]), { role: 'user', content: input }];
}
// Small models copy words from their examples. A text value must appear in what the person said, or it becomes null.
function ground(values, fields, input) {
  const said = input.toLowerCase(), out = { ...values };
  for (const f of fields) if (f.type === 'text' && typeof out[f.name] === 'string' && !said.includes(out[f.name].toLowerCase().trim())) out[f.name] = null;
  return out;
}
// Template: {field}, {field:upper|lower|title}, {field?Fallback}; [ ... ] drops when a field inside (without a fallback) is empty.
function render(template, values) {
  const fmt = (v, how) => how === 'upper' ? v.toUpperCase() : how === 'lower' ? v.toLowerCase() : how === 'title' ? v.replace(/\b\w/g, ch => ch.toUpperCase()) : v;
  const fill = (part, strict) => part.replace(/\{([a-z][a-z0-9_]*)(?::(upper|lower|title))?(?:\?([^}]*))?\}/g, (_, name, how, fallback) => {
    const v = values[name];
    if (v === null || v === undefined || v === '') { if (fallback !== undefined) return fallback; if (strict) throw new Error('empty'); return ''; }
    return fmt(String(v), how);
  });
  return template.replace(/\[([^\]]*)\]/g, (_, part) => { try { return fill(part, true); } catch { return ''; } })
    .split(/(\{[^}]*\})/).map(p => fill(p, false)).join('').replace(/\s+/g, ' ').trim();
}

// ---- Running the model ------------------------------------------------------------------------------------------
// One chat completion with guided decoding. fields: JSON output, or null for one line of text.
async function chat(post, { messages, fields = null, temperature = 0, maxTokens = 60, deadline = Infinity, extra = {}, seed = 350 }) {
  const { prompt } = await post('/apply-template', { messages });
  const g = await guidedComplete(post, { prompt, grammar: fields ? fieldsGrammar(fields) : TEXT_GRAMMAR, nPredict: maxTokens, temperature, seed, extra, deadline });
  const text = g.text.trim();
  let json = null;
  if (fields && g.done) { try { json = JSON.parse(text); } catch {} }
  return { done: g.done, text, json, passes: g.passes, promptTokens: g.promptTokens, cachedTokens: Math.max(0, (g.promptTokens || 0) - (g.promptN || 0)) };
}
// A turn for a setup: model output, grounding, then the reply that is texted, spoken or shown.
async function turn(post, setup, input, { deadline, extra } = {}) {
  const text = String(input || '').trim().slice(0, LIMITS.input);
  const r = await chat(post, { messages: setupMessages(setup, text), fields: setup.mode === 'json' ? setup.fields : null,
    temperature: setup.temperature, maxTokens: setup.maxTokens, deadline, extra });
  if (!r.done) {
    // Out of time: a text reply keeps what was written up to its last full sentence; half a JSON object is no use.
    const cut = setup.mode === 'text' ? cutShort(r.text) : '';
    if (cut) return { ...r, status: 'cut', output: cut, reply: cut };
    return { ...r, status: 'timeout', output: null, reply: 'That took too long for me. Try a shorter message.' };
  }
  if (setup.mode === 'text') {
    // Stopped by the max reply length mid-sentence: end at the last full sentence instead.
    const whole = /[.!?…]["')\]]?$/.test(r.text) ? '' : cutShort(r.text, false);
    if (whole) return { ...r, status: 'cut', output: whole, reply: whole };
    return { ...r, status: 'ok', output: r.text, reply: r.text };
  }
  if (!r.json) return { ...r, status: 'error', output: null, reply: 'Sorry, I could not work that out. Try again?' };
  const output = setup.grounded ? ground(r.json, setup.fields, text) : r.json;
  return { ...r, status: 'ok', output, reply: setup.template ? render(setup.template, output) : JSON.stringify(output) };
}
// Text cut off mid-way, ended at its last full sentence, else (words) its last whole word plus "…"; '' if too little.
function cutShort(text, words = true) {
  const t = String(text || '').trim(), sentence = /^[\s\S]*[.!?](?=\s|$)/.exec(t)?.[0];
  if (sentence && sentence.length >= 8) return sentence;
  if (!words) return '';
  const kept = t.split(/\s+/).slice(0, -1);
  return kept.length >= 3 ? kept.join(' ').replace(/[,;:]$/, '') + '…' : '';
}
module.exports = { PRESETS, DEFAULT, LIMITS, cutShort, validateConfig, matchesFields, fieldsGrammar, schemaToFields, setupMessages, ground, render, chat, turn, TEXT_GRAMMAR };
