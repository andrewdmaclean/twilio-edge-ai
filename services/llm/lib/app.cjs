// twilio-llm application logic, shared by the Twilio Functions (entry.cjs) and the local runner (local.cjs).
// server: the model (runtime/twilio/engine.cjs in a Function, a local llama-server on a Mac); sync: a Sync client
// (runtime/twilio/sync.cjs, or an in-memory stand-in locally).
// - The live setup is the Sync Document `config`; the built-in default answers when it is missing or invalid.
// - Every LLM turn is logged to the Sync List `turns` (24 h): source, input, output, reply, timing. Never caller
//   details: no phone numbers, call or message SIDs, webhook fields or API keys.
const { randomUUID, timingSafeEqual, createHash } = require('node:crypto');
const llm = require('./llm.cjs');
const { MODELS, DEFAULT_MODEL, warmPlan, loadParts, describe } = require('./models.cjs');

const CONFIG = 'config', TURNS = 'turns', TURN_TTL = 86400, MAX_PROMPT_TOKENS = 900, BUDGET_MS = 7000;
// Compare secrets without leaking their length or contents through timing.
function sameSecret(given, expected) {
  if (typeof given !== 'string' || typeof expected !== 'string' || !expected) return false;
  const a = createHash('sha256').update(given).digest(), b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}
// available(): the model ids this Service has (its manifest). freshTokens: the most new prompt tokens one API request
// reads before answering; by default two thirds of the model's warm-up chunk (Granite reads ~30 tokens/s on Twilio).
function createApp({ server, sync, now = Date.now, freshTokens = null, available = () => [DEFAULT_MODEL] }) {
  const post = async (route, body) => {
    const r = await fetch(server.BASE + route, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(9000) });
    if (!r.ok) throw new Error(`model server ${r.status}`);
    return r.json();
  };
  let warmFor = null; // the setup version whose prompt this container has cached
  let apiCached = []; // the prompt tokens cached in the `api` slot (API callers' own prompts)

  // A saved model that is no longer in the Service falls back to Granite (or whatever the Service has).
  const usable = id => { const have = available(); return have.includes(id) ? id : have.includes(DEFAULT_MODEL) ? DEFAULT_MODEL : have[0]; };
  // The saved setup, read fresh for every request. Nothing saved yet: the built-in default. A Sync hiccup: one retry,
  // then the last setup this copy read (never the default by mistake). A saved setup that no longer passes the
  // checks (a later deploy tightened them): the default, with `problem` and `saved` so the playground can show it.
  let lastGood = null;
  async function getSetup() {
    let doc;
    try { doc = await sync.getDoc(CONFIG).catch(() => sync.getDoc(CONFIG)); }
    catch (error) {
      if (lastGood) return lastGood;
      throw new Error(`Could not read the setup from Sync: ${error.message}`);
    }
    let setup;
    if (doc?.data) {
      try { setup = { ...llm.validateConfig(doc.data), version: Number(doc.data.version) || 0 }; }
      catch (error) {
        console.error('saved setup is invalid:', error.message);
        return { ...llm.validateConfig(llm.DEFAULT), model: usable(DEFAULT_MODEL), version: -1, problem: error.message, saved: doc.data };
      }
    }
    setup ??= { ...llm.validateConfig(llm.DEFAULT), version: 0 };
    lastGood = { ...setup, model: usable(setup.model) };
    return lastGood;
  }
  async function saveSetup(raw) {
    const setup = { ...llm.validateConfig(raw), version: now() };
    if (raw?.model && !available().includes(raw.model))
      throw new Error(MODELS[raw.model] ? `${MODELS[raw.model].name} is not in this Service yet. Add it with: bash services/llm/model.sh add ${raw.model}` : `Unknown model: ${raw.model}`);
    await sync.setDoc(CONFIG, setup);
    return setup;
  }
  const loaded = setup => server.status().model === setup.model && !['load0', 'load1', 'start'].includes(server.status().next);
  const ready = setup => warmFor === setup.version && server.status().model === setup.model && server.status().ready;
  // One warm-up step for the live setup: switch to its model if needed, load, start, then cache its prompt in chunks.
  // A step that fails (say, a slow first read on a fresh server) is reported, not thrown: the caller just tries again.
  async function warmStep(env) {
    const setup = await getSetup();
    server.use({ id: setup.model, args: MODELS[setup.model].args, warm: warmPlan(setup.model), parts: loadParts(setup.model) });
    if (warmFor !== setup.version) { server.resetWarm(); warmFor = setup.version; }
    let r;
    try { r = await server.step(env, { main: () => ({ messages: llm.setupMessages(setup, 'Hello') }) }); }
    catch (error) { console.error('warm-up step failed:', error.message); return { ...server.status(), ready: false, stepError: error.message, setup: setup.name }; }
    if (r.step === 'start') apiCached = []; // a new server has an empty cache
    return { ...r, ready: ready(setup), setup: setup.name };
  }
  async function log(entry) {
    try { await sync.addItem(TURNS, { id: randomUUID(), at: now(), ...entry }, TURN_TTL); } catch (error) { console.error('turn log failed:', error.message); }
  }
  // A prompt that is not cached in the `api` slot is read in chunks, one per request (Twilio reads ~30 tokens/s).
  // Returns { ids } once what is left fits in one request, or { ids, upto } after reading one more chunk.
  async function readPrompt(messages, model) {
    const { prompt } = await post('/apply-template', { messages });
    const ids = (await post('/tokenize', { content: prompt, add_special: false, parse_special: true })).tokens;
    const chunk = MODELS[model].chunk, fresh = freshTokens ?? Math.round(chunk * 2 / 3);
    let same = 0; while (same < apiCached.length && apiCached[same] === ids[same]) same++;
    if (ids.length - same <= fresh) return { ids };
    const upto = Math.min(ids.length, same + chunk);
    await post('/completion', { prompt: ids.slice(0, upto), n_predict: 0, cache_prompt: true, ...server.extraFor('api') });
    apiCached = ids.slice(0, upto);
    return { ids, upto };
  }
  // A turn with the live setup (SMS, call, API, playground), or with the playground's unsaved edits (draft). A draft
  // runs on the live model in the `api` slot, so the live setup's cached prompt stays put. Returns { status: 'warming' }
  // while the model loads, { status: 'reading', upto, of } while an edited prompt is read, { status: 'invalid', error }.
  async function runTurn({ source, input, convo = null, draft = null }) {
    const t0 = now(), live = await getSetup();
    let setup = live, ids = null;
    if (draft) { try { setup = { ...llm.validateConfig(draft), model: live.model, version: null }; } catch (e) { return { status: 'invalid', error: e.message }; } }
    if (draft ? !loaded(live) : !ready(live)) return { status: 'warming', ...server.status() };
    if (draft) {
      const read = await readPrompt(llm.setupMessages(setup, String(input || '').trim().slice(0, llm.LIMITS.input)), live.model);
      if (read.upto) return { status: 'reading', upto: read.upto, of: read.ids.length };
      ids = read.ids;
    }
    const r = await llm.turn(post, setup, input, { deadline: t0 + BUDGET_MS, extra: server.extraFor(draft ? 'api' : 'main') });
    if (ids) apiCached = ids;
    const entry = { source, convo, model: setup.model, setup: draft ? `${setup.name} (unsaved edits)` : setup.name, version: setup.version, input: String(input).slice(0, llm.LIMITS.input), output: r.output, reply: r.reply,
      status: r.status, ms: now() - t0, passes: r.passes, promptTokens: r.promptTokens, cachedTokens: r.cachedTokens };
    await log(entry);
    return entry;
  }

  // ---- OpenAI-compatible /v1/chat/completions ---------------------------------------------------------------
  const error = (status, message, type = 'invalid_request_error', headers = {}) => ({ status, headers, body: { error: { message, type, code: type } } });
  const textOf = c => (typeof c === 'string' ? c : Array.isArray(c) ? c.map(p => (p?.type === 'text' ? p.text : '')).join('') : '');
  async function chatCompletion(body, env) {
    const t0 = now();
    if (!body || !Array.isArray(body.messages) || !body.messages.length) return error(400, 'messages is required.');
    if (body.stream) return error(400, 'stream is not supported: a Twilio Function returns the whole response at once.');
    if (body.tools || body.functions) return error(400, 'tools are not supported yet; use response_format json_schema for structured output.');
    const messages = body.messages.map(m => ({ role: m.role, content: textOf(m.content) }));
    if (!messages.every(m => ['system', 'user', 'assistant'].includes(m.role))) return error(400, 'roles must be system, user or assistant.');
    let fields = null;
    const rf = body.response_format;
    if (rf?.type === 'json_schema') { try { fields = llm.schemaToFields(rf.json_schema?.schema); } catch (e) { return error(400, e.message); } }
    else if (rf && rf.type !== 'text') return error(400, 'response_format must be text or json_schema.');
    // No system message: answer with the live playground setup (its system prompt, examples and output shape).
    const live = !messages.some(m => m.role === 'system') && !rf;
    const setup = await getSetup();
    if (live ? !ready(setup) : !loaded(setup)) {
      const step = env ? await warmStep(env).catch(e => ({ error: e.message })) : server.status();
      return error(503, `The model is warming up (step ${(step.done ?? 0) + 1} of ${step.steps ?? '?'}). Retry in about 10 seconds.`, 'warming_up', { 'Retry-After': '10' });
    }
    const lastUser = [...messages].reverse().find(m => m.role === 'user')?.content || '';
    const final = live ? llm.setupMessages(setup, lastUser) : messages;
    const { prompt } = await post('/apply-template', { messages: final });
    const ids = (await post('/tokenize', { content: prompt, add_special: false, parse_special: true })).tokens, promptTokens = ids.length;
    if (promptTokens > MAX_PROMPT_TOKENS) return error(400, `The prompt is ${promptTokens} tokens; this model in a Function handles up to ${MAX_PROMPT_TOKENS}.`);
    // A long new prompt is read in chunks over several requests (503 + Retry-After, which the OpenAI SDKs retry on
    // their own). After that, only what changed (usually the last message) is processed.
    if (!live) {
      const read = await readPrompt(final, setup.model);
      if (read.upto) return error(503, `Reading your prompt: ${read.upto} of ${promptTokens} tokens so far. Retry now (the OpenAI SDKs retry on their own).`, 'reading_prompt', { 'Retry-After': '1' });
    }
    // Text replies are capped at what the model writes within one Function call (see llm.LIMITS).
    const json = live ? setup.mode === 'json' : Boolean(fields), cap = json ? llm.LIMITS.jsonTokens : llm.LIMITS.textTokens;
    const maxTokens = Math.min(cap, Math.max(1, Number(body.max_completion_tokens ?? body.max_tokens ?? 60) || 60));
    const temperature = Math.min(1, Math.max(0, Number(body.temperature ?? 0) || 0));
    const r = await llm.chat(post, { messages: final, fields: live ? (setup.mode === 'json' ? setup.fields : null) : fields, temperature, maxTokens,
      deadline: t0 + BUDGET_MS, extra: server.extraFor(live ? 'main' : 'api') });
    if (!live) apiCached = ids;
    let content = r.text;
    if (live && setup.mode === 'json' && r.json && setup.grounded) content = JSON.stringify(llm.ground(r.json, setup.fields, lastUser));
    const completionTokens = content ? (await post('/tokenize', { content, add_special: false })).tokens.length : 0;
    await log({ source: 'api', convo: null, model: setup.model, setup: live ? setup.name : 'custom (API)', version: live ? setup.version : null, input: lastUser.slice(0, llm.LIMITS.input),
      output: r.json ?? content, reply: content, status: r.done ? 'ok' : 'timeout', ms: now() - t0, passes: r.passes, promptTokens, cachedTokens: r.cachedTokens });
    return { status: 200, headers: {}, body: { id: 'chatcmpl-' + randomUUID().replace(/-/g, '').slice(0, 24), object: 'chat.completion', created: Math.floor(t0 / 1000), model: setup.model,
      choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: r.done ? 'stop' : 'length' }],
      usage: { prompt_tokens: promptTokens, completion_tokens: completionTokens, total_tokens: promptTokens + completionTokens } } };
  }
  // OpenAI-style model list: what this Service has. Requests always run the live setup's model (picked in the playground).
  const models = () => ({ object: 'list', data: available().map(id => ({ id, object: 'model', created: 1730000000, owned_by: `${MODELS[id].maker} (running in a Twilio Function)` })) });
  // For the playground: every known model, and whether this Service has it.
  const catalog = () => Object.keys(MODELS).map(id => ({ ...describe(id), available: available().includes(id) }));
  return { getSetup, saveSetup, warmStep, runTurn, chatCompletion, models, catalog, ready: async () => ready(await getSetup()), status: () => server.status() };
}
module.exports = { createApp, sameSecret };
