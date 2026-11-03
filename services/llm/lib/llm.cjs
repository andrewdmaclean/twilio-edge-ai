// The model side of twilio-llm: a setup (system prompt, output shape, examples, reply template) becomes chat
// messages and a grammar; guided decoding (scripts/guided-decode.cjs) produces the output; code checks it and fills
// the reply template. A Decide setup (decision models) is a list of questions instead: llama-server's /v1/systemone
// answers each one with a probability for every option, and the answers fill the same reply template.
// Pure: talks to llama-server only through the `post(route, body, timeoutMs)` function it is given.
const { guidedComplete } = require('../../../scripts/guided-decode.cjs');
const { MODELS, DEFAULT_MODEL, isDecision } = require('./models.cjs');
const DEFAULT_DECISION_MODEL = 'laya-multilingual';

// ---- Presets ----------------------------------------------------------------------------------------------------
// Superhero is measured in research/system-prompt-bench (base Granite 350M, 90% of fields right with grounding).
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
  // Measured on Twilio with Laya multilingual (research/twilio-bench): team 10/12, urgency 8/12, ~4-5 s for both.
  'support-router': {
    name: 'Support router (decision model)',
    system: '', mode: 'decide', fields: [], grounded: false, examples: [],
    questions: [
      { name: 'team', type: 'choice', instructions: 'Which team should handle this customer support message?',
        options: [{ name: 'billing', description: 'payments, charges, refunds, invoices' }, { name: 'technical', description: 'the app, website or a device is broken, slow or crashing' },
          { name: 'account', description: 'login, password, email, profile settings' }, { name: 'shipping', description: 'deliveries, parcels and tracking' },
          { name: 'other', description: 'anything else' }] },
      { name: 'urgency', type: 'choice', instructions: 'How urgent is this customer support message?',
        options: [{ name: 'low', description: 'a question or a simple request' }, { name: 'medium', description: 'a problem that needs fixing but is not blocking' },
          { name: 'high', description: 'the customer cannot use the service, money was lost or security is at risk' }] },
    ],
    template: 'Thanks! This goes to our {team} team, {urgency} priority. Someone will get back to you soon.',
    greeting: 'Thanks for calling support. Tell me what is going on.',
    temperature: 0, maxTokens: 60,
    tries: ['I was charged twice this month, please refund me', 'the app crashes every time I open it and I cannot work', 'my parcel is a week late, where is it?'],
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
// Decide setups: questions (each model has its own maxQuestions), instructions, options and their descriptions. A
// question and its options must stay short: the model reads them again with the whole message for every question.
const LIMITS = { system: 2000, template: 300, greeting: 200, fields: 6, choices: 8, examples: 4, input: 300, textTokens: 40, jsonTokens: 80, setupChars: 3200,
  questions: 4, instructions: 200, description: 80, levels: 5, questionChars: 600 };
const NAME = /^[a-z][a-z0-9_]{0,24}$/, SAFE = /^[^"\\\n]{1,30}$/;
function validateConfig(c) {
  const fail = m => { throw new Error(m); };
  if (!c || typeof c !== 'object') fail('Setup must be an object.');
  if (!['json', 'text', 'decide'].includes(c.mode)) fail('Output must be json, text or decide.');
  // A Decide setup needs a decision model and a JSON or Text setup a text model. No model given: the default of its kind.
  const decide = c.mode === 'decide', model = MODELS[c.model] ? c.model : decide ? DEFAULT_DECISION_MODEL : DEFAULT_MODEL;
  if (decide !== isDecision(model)) fail(decide ? `Decide setups need a decision model (Laya multilingual or Julia-1), not ${MODELS[model].name}.`
    : `${MODELS[model].name} is a decision model: it answers Decide setups (questions), not ${c.mode === 'json' ? 'JSON' : 'Text'} ones.`);
  if (decide) return validateDecide(c, model, fail);
  if (typeof c.system !== 'string' || !c.system.trim() || c.system.length > LIMITS.system) fail(`System prompt must be 1-${LIMITS.system} characters (about 300 words).`);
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
    temperature: num(c.temperature, 0, 1, 0), maxTokens: Math.round(num(c.maxTokens, 10, cap, Math.min(60, cap))), model };
}
// Decide: 1 to the model's maxQuestions questions. choice: 2-8 options (a short description each helps the model);
// yesno: no options; score: 2-5 levels, lowest first. Names are lowercase words, used as {name} in the reply template.
function validateDecide(c, model, fail) {
  const max = Math.min(LIMITS.questions, MODELS[model].maxQuestions || LIMITS.questions), qs = c.questions;
  if (!Array.isArray(qs) || !qs.length) fail('A Decide setup needs at least one question.');
  if (qs.length > max) fail(`${MODELS[model].name} answers at most ${max} question${max > 1 ? 's' : ''} per message: each one re-reads the message, and a turn has 7 seconds.`);
  const seen = new Set(), text = (v, n) => typeof v === 'string' && v.trim() && v.length <= n && !/[\n\r]/.test(v);
  const questions = qs.map(q => {
    if (!NAME.test(q?.name || '') || seen.has(q.name)) fail(`Question names must be unique lowercase words (a-z, 0-9, _): ${q?.name}`);
    seen.add(q.name);
    if (!['choice', 'yesno', 'score'].includes(q.type)) fail(`Question ${q.name}: type must be choice, yesno or score.`);
    if (!text(q.instructions, LIMITS.instructions)) fail(`Question ${q.name}: write the question in 1-${LIMITS.instructions} characters, on one line.`);
    const out = { name: q.name, type: q.type, instructions: q.instructions.trim() };
    if (q.type === 'choice') {
      const opts = Array.isArray(q.options) ? q.options : [], names = new Set();
      if (opts.length < 2 || opts.length > LIMITS.choices) fail(`Question ${q.name}: 2-${LIMITS.choices} options.`);
      out.options = opts.map(o => {
        if (!SAFE.test(o?.name || '') || names.has(o.name)) fail(`Question ${q.name}: option names must be unique, 1-30 characters, no quotes.`);
        names.add(o.name);
        if (o.description != null && o.description !== '' && !text(o.description, LIMITS.description)) fail(`Question ${q.name}, option ${o.name}: describe it in at most ${LIMITS.description} characters, on one line.`);
        return { name: o.name, description: o.description ? o.description.trim() : '' };
      });
    }
    if (q.type === 'score') {
      const levels = Array.isArray(q.levels) ? q.levels : [];
      if (levels.length < 2 || levels.length > LIMITS.levels || !levels.every(l => text(l, 60))) fail(`Question ${q.name}: 2-${LIMITS.levels} levels, lowest first, each 1-60 characters.`);
      out.levels = levels.map(l => l.trim());
    }
    if (JSON.stringify(out).length > LIMITS.questionChars) fail(`Question ${q.name} is too long: keep the question and its options under ${LIMITS.questionChars} characters.`);
    return out;
  });
  const template = String(c.template || '');
  if (template.length > LIMITS.template) fail(`Reply template must be at most ${LIMITS.template} characters.`);
  return { preset: typeof c.preset === 'string' ? c.preset.slice(0, 40) : 'custom', name: String(c.name || 'Custom').slice(0, 60), system: '', mode: 'decide',
    fields: [], questions, grounded: false, template, examples: [], greeting: String(c.greeting || DEFAULT.greeting).slice(0, LIMITS.greeting), temperature: 0, maxTokens: 60, model };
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

// ---- Decide (decision models) ------------------------------------------------------------------------------------
// The setup's questions as llama-server /v1/systemone questions (the TypeSafe format: choice, noul, score).
function systemoneQuestions(questions) {
  return Object.fromEntries(questions.map(q => [q.name, q.type === 'choice' ? { type: 'choice', instructions: q.instructions, criteria: Object.fromEntries(q.options.map(o => [o.name, o.description || null])) }
    : q.type === 'score' ? { type: 'score', instructions: q.instructions, criteria: q.levels } : { type: 'noul', instructions: q.instructions }]));
}
// The answers as template values (choice: the option, yesno: "yes"/"no", score: the most likely level) and as
// probabilities per answer, for the playground's bars and the log.
function readAnswers(questions, answers) {
  const output = {}, probabilities = {};
  for (const q of questions) {
    const a = answers?.[q.name];
    if (!a) { output[q.name] = null; continue; }
    if (q.type === 'yesno') { const p = Number(a.noul); output[q.name] = p >= 0.5 ? 'yes' : 'no'; probabilities[q.name] = { yes: p, no: 1 - p }; }
    else if (q.type === 'score') {
      probabilities[q.name] = Object.fromEntries(q.levels.map((l, i) => [l, Number(a.probabilities?.[i] ?? 0)]));
      output[q.name] = Object.entries(probabilities[q.name]).reduce((best, e) => (e[1] > best[1] ? e : best))[0];
    } else { probabilities[q.name] = Object.fromEntries(q.options.map(o => [o.name, Number(a.probabilities?.[o.name] ?? 0)])); output[q.name] = a.choice; }
  }
  return { output, probabilities };
}
async function decide(post, setup, input, { deadline = Infinity } = {}) {
  const ms = Number.isFinite(deadline) ? Math.max(1000, Math.min(9000, deadline - Date.now())) : 9000;
  let r;
  try { r = await post('/v1/systemone', { state: input, questions: systemoneQuestions(setup.questions) }, ms); }
  catch (error) {
    const timeout = /timeout|abort/i.test(String(error?.name) + String(error?.message));
    return { done: false, status: timeout ? 'timeout' : 'error', output: null, probabilities: null, passes: setup.questions.length,
      reply: timeout ? 'That took too long for me. Try a shorter message.' : 'Sorry, I could not work that out. Try again?' };
  }
  const { output, probabilities } = readAnswers(setup.questions, r.answers);
  const reply = setup.template ? render(setup.template, output)
    : setup.questions.map(q => `${q.name}: ${output[q.name]}`).join(', ');
  return { done: true, status: 'ok', output, probabilities, reply, passes: setup.questions.length, promptTokens: r.usage?.input_tokens ?? null, cachedTokens: 0 };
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
  if (setup.mode === 'decide') return decide(post, setup, text, { deadline });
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
module.exports = { PRESETS, DEFAULT, DEFAULT_DECISION_MODEL, LIMITS, cutShort, validateConfig, matchesFields, fieldsGrammar, schemaToFields, setupMessages, ground, render, chat, turn,
  decide, systemoneQuestions, readAnswers, TEXT_GRAMMAR };
