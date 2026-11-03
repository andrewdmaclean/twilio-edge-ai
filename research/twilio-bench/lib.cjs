// A temporary Service that measures, inside a real Function, what research/decision-bench and tool-bench measured on
// the Mac: decision models (Julia-1, Laya multilingual, Laya English) and Qwen3 0.6B tool routing. Uses the
// shared runtime (runtime/twilio/engine.cjs) with the demo's settings. Bundled into functions/bench-lib.private.js.
// GET /bench?key=K&model=<MODELS key>&op=step|decide|tools|probe|gen|info|cpu&max=N  (one step, or up to N messages)
// Run 3 (probe, gen, the _nr/_lm variants): is the 4-bit repack's second copy of the weights making Laya English slow?
const fs = require('node:fs'), crypto = require('node:crypto');
const { createEngine } = require('../../runtime/twilio/engine.cjs');
const { TASKS } = require('../system-prompt-bench/tasks.cjs');
const { questionsFor } = require('../decision-bench/questions.cjs');

// The demo's engine (2 slots x 1024 tokens). Laya reads each prompt in one batch, so it gets one slot and a 512 batch.
// Qwen3's prompt cache is ~4x Granite's per token, so it stores it in 8-bit (needs flash attention).
const engine = createEngine({ slots: ['main', 'api'], contextPerSlot: 1024 });
const DECIDE = ['-np', '1', '-c', '512', '-b', '512', '-ub', '512'];
const MODELS = {
  julia: { id: 'julia-1-q8_0', parts: 2, args: DECIDE, warm: [] },
  lmul: { id: 'laya-multi-q8_0', parts: 4, args: DECIDE, warm: [] },
  laya: { id: 'laya-q4_0', parts: 3, args: ['-np', '1', '-c', '512', '-b', '512', '-ub', '512'], warm: [] },
  qwen3: { id: 'qwen3-0.6b-q4_0', parts: 4, args: ['-fa', 'on', '-ctk', 'q8_0', '-ctv', 'q8_0'], warm: [['main', 150], ['main', 300], ['main', 450]] },
  // The same files with repacking off (--no-repack), or repacked without memory-mapping the file (--load-mode none).
  // Their ids are manifest aliases of the same pieces, so switching restarts llama-server with the new flags.
  laya_nr: { id: 'laya-q4_0-nr', parts: 3, args: [...DECIDE, '--no-repack'], warm: [] },
  laya_lm: { id: 'laya-q4_0-lm', parts: 3, args: [...DECIDE, '--load-mode', 'none'], warm: [] },
  granite: { id: 'granite-4.0-350m', parts: 3, args: [], warm: [] },
  granite_nr: { id: 'granite-nr', parts: 3, args: ['--no-repack'], warm: [] },
  granite_lm: { id: 'granite-lm', parts: 3, args: ['--load-mode', 'none'], warm: [] },
};
// One decision question over messages of three lengths, and a fixed ~100-token prompt for Granite.
const PROBE_STATES = {
  short: 'where is order 48213?',
  medium: 'Hi, I ordered a blue jacket two weeks ago and the tracking page still says it has not shipped. Order 48213. Can you check?',
  long: 'Hello, I placed order 48213 on the 2nd for a blue rain jacket, size medium, and paid for express shipping. The confirmation email said it would arrive within three days, but the tracking page has said "label created" for almost two weeks now and nobody has answered my two emails. I need it for a trip on Friday. Could you look up what is happening with this order and tell me whether it will arrive in time?',
};
const PROBE_QUESTION = { tool: { type: 'choice', instructions: 'Which tool should handle this customer message?',
  criteria: { lookup_order: 'asks about an order', schedule_callback: 'wants a call back', transfer_to_human: 'wants a person', none: 'none of these' } } };
const GEN_PROMPT = 'The history of the telephone begins in the nineteenth century, when inventors in several countries raced to send the human voice over wires. '
  + 'Early devices were fragile and loud, and calls needed operators who connected each line by hand at a switchboard. Over the following decades, ';
const BUDGET_MS = 6500;
const toolTask = TASKS.find(t => t.id === 'tool-routing');
// system-prompt-bench's "one example per answer" mode, which got 10/10 on the Mac.
const toolMessages = input => [{ role: 'system', content: toolTask.system },
  ...[...toolTask.examples, ...toolTask.balanced].flatMap(([u, a]) => [{ role: 'user', content: u }, { role: 'assistant', content: JSON.stringify(a) }]),
  { role: 'user', content: input }];

const post = async (route, body, ms = 8000) => { const r = await fetch(engine.BASE + route, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(ms) });
  if (!r.ok) throw new Error(`${route} ${r.status} ${(await r.text()).slice(0, 200)}`); return r.json(); };
const meminfo = () => { try { const t = fs.readFileSync('/proc/meminfo', 'utf8'), v = k => Math.round(Number(new RegExp(`${k}:\\s+(\\d+)`).exec(t)[1]) / 1024); return { totalMB: v('MemTotal'), availableMB: v('MemAvailable') }; } catch { return null; } };
const serverRss = () => { try { const pid = fs.readdirSync('/proc').filter(p => /^\d+$/.test(p)).find(p => { try { return fs.readFileSync(`/proc/${p}/cmdline`, 'utf8').includes('llama-server'); } catch { return false; } });
  return pid ? Math.round(Number(/VmRSS:\s+(\d+)/.exec(fs.readFileSync(`/proc/${pid}/status`, 'utf8'))[1]) / 1024) : null; } catch { return null; } };
// The llama-server process's page faults (major = read from disk), disk reads and resident memory split into
// anonymous (its own copies) and file-backed (mapped from /tmp/model.gguf).
function proc() {
  try {
    const pid = fs.readdirSync('/proc').filter(p => /^\d+$/.test(p)).find(p => { try { return fs.readFileSync(`/proc/${p}/cmdline`, 'utf8').includes('llama-server'); } catch { return false; } });
    if (!pid) return null;
    const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1].split(' '), status = fs.readFileSync(`/proc/${pid}/status`, 'utf8');
    const kb = k => Math.round(Number(new RegExp(`${k}:\\s+(\\d+)`).exec(status)?.[1] ?? NaN) / 1024);
    let readBytes = null; try { readBytes = Number(/read_bytes:\s+(\d+)/.exec(fs.readFileSync(`/proc/${pid}/io`, 'utf8'))[1]); } catch {}
    return { minflt: Number(stat[7]), majflt: Number(stat[9]), readBytes, rssMB: kb('VmRSS'), anonMB: kb('RssAnon'), fileMB: kb('RssFile') };
  } catch { return null; }
}
const delta = (a, b) => a && b && { minflt: b.minflt - a.minflt, majflt: b.majflt - a.majflt, readMB: a.readBytes == null ? null : Math.round((b.readBytes - a.readBytes) / 1e5) / 10 };
async function probe(event) {
  const before = proc(), t = Date.now(), r = await post('/v1/systemone', { state: PROBE_STATES[event.len] || PROBE_STATES.short, questions: PROBE_QUESTION }, 9000), ms = Date.now() - t, after = proc();
  return { ms, inputTokens: r.usage?.input_tokens, choice: r.answers.tool.choice, faults: delta(before, after), proc: after };
}
async function gen() {
  const before = proc(), t = Date.now(), r = await post('/completion', { prompt: GEN_PROMPT, n_predict: 16, temperature: 0, ignore_eos: true, cache_prompt: false }, 9000), ms = Date.now() - t, after = proc();
  return { ms, prompt: r.timings.prompt_n, promptTps: Number(r.timings.prompt_per_second.toFixed(1)), gen: r.timings.predicted_n, genTps: Number(r.timings.predicted_per_second.toFixed(1)), faults: delta(before, after), proc: after };
}
const norm = v => (typeof v === 'string' ? v.trim().toLowerCase().replace(/^#/, '') : v);

async function decide(event, t0) {
  const task = TASKS.find(t => t.id === event.task), style = event.style || 'labels', rows = [];
  let i = Number(event.from || 0); const end = Math.min(task.cases.length, i + Number(event.max || 1));
  for (; i < end && Date.now() - t0 < BUDGET_MS; i++) {
    const [input, goldAll] = task.cases[i], questions = questionsFor(task.id, style), t = Date.now();
    const r = await post('/v1/systemone', { state: input, questions });
    const out = Object.fromEntries(Object.entries(r.answers).map(([k, a]) => [k, a.type === 'noul' ? a.noul >= 0.5 : a.choice]));
    const fields = Object.keys(questions).filter(k => norm(out[k]) === norm(goldAll[k])).length;
    rows.push({ input, out, fields, total: Object.keys(questions).length, ms: Date.now() - t, inputTokens: r.usage?.input_tokens });
  }
  return { rows, next: i < task.cases.length ? i : null };
}
async function tools(event, t0) {
  const rows = [];
  let i = Number(event.from || 0); const end = Math.min(toolTask.cases.length, i + Number(event.max || 1));
  for (; i < end && Date.now() - t0 < BUDGET_MS; i++) {
    const [input, gold] = toolTask.cases[i], t = Date.now();
    const { prompt } = await post('/apply-template', { messages: toolMessages(input) });
    const r = await post('/completion', { prompt, n_predict: 160, temperature: 0, cache_prompt: true, json_schema: toolTask.schema, ...engine.extraFor('main') }, 9000);
    let out = null; try { out = JSON.parse(r.content); } catch {}
    const fields = out ? Object.keys(gold).filter(k => k === 'when' && typeof gold[k] === 'string' ? typeof out[k] === 'string' && norm(out[k]).includes(norm(gold[k])) : norm(out[k]) === norm(gold[k])).length : 0;
    rows.push({ input, out, fields, total: 3, ms: Date.now() - t, timings: r.timings && { cache: r.timings.cache_n, prompt: r.timings.prompt_n, promptMs: Math.round(r.timings.prompt_ms), gen: r.timings.predicted_n, genMs: Math.round(r.timings.predicted_ms) } });
  }
  return { rows, next: i < toolTask.cases.length ? i : null };
}
function info() {
  const cpu = (() => { try { const t = fs.readFileSync('/proc/cpuinfo', 'utf8'); return { model: /model name\s*:\s*(.+)/.exec(t)?.[1], cores: (t.match(/^processor/gm) || []).length,
    flags: ['avx2', 'avx512f', 'avx512_vnni', 'avx512_bf16', 'amx_tile', 'amx_int8'].filter(f => new RegExp(`\\b${f}\\b`).test(/flags\s*:\s*(.+)/.exec(t)?.[1] || '')) }; } catch { return null; } })();
  let backend = null; try { backend = fs.readFileSync('/tmp/llama-server.log', 'utf8').split('\n').filter(l => /load_backend|CPU_REPACK|repack|AMX|system_info/i.test(l)).slice(0, 8); } catch {}
  return { cpu, backend, mem: meminfo(), serverRssMB: serverRss(), lambdaMemory: process.env.AWS_LAMBDA_FUNCTION_MEMORY_SIZE };
}
// How much of one CPU core this Function gets: CPU time used by a 2 s busy loop, over the wall time.
function cpuShare() { const c0 = process.cpuUsage(), t0 = process.hrtime.bigint(); let x = 0; while (Number(process.hrtime.bigint() - t0) < 2e9) x += Math.sqrt(x + 1);
  const c = process.cpuUsage(c0); return { share: Number(((c.user + c.system) / 2e6).toFixed(2)), x: x > 0 }; }

async function handle(context, event) {
  const t0 = Date.now(), res = new Twilio.Response();
  res.appendHeader('Content-Type', 'application/json');
  const key = Buffer.from(String(event.key || '')), want = Buffer.from(String(context.BENCH_KEY || ''));
  if (!want.length || key.length !== want.length || !crypto.timingSafeEqual(key, want)) { res.setStatusCode(403); res.setBody({ error: 'forbidden' }); return res; }
  try {
    let body;
    if (event.op === 'info') body = info();
    else if (event.op === 'cpu') body = cpuShare();
    else {
      const m = MODELS[event.model]; if (!m) throw new Error(`model must be one of ${Object.keys(MODELS).join(', ')}`);
      engine.use(m);
      const env = { domain: context.DOMAIN_NAME, authToken: context.AUTH_TOKEN, loaderPath: Runtime.getFunctions()['loader'].path, manifestPath: Runtime.getAssets()['/manifest.json'].path };
      if (!engine.status().ready) body = { warming: await engine.step(env, { main: () => ({ messages: toolMessages('hello') }) }) };
      else if (event.op === 'decide') body = await decide(event, t0);
      else if (event.op === 'tools') body = await tools(event, t0);
      else if (event.op === 'probe') body = await probe(event);
      else if (event.op === 'gen') body = await gen();
      else body = { status: engine.status(), proc: proc() };
    }
    res.setBody({ ...body, mem: meminfo(), serverRssMB: serverRss(), ms: Date.now() - t0 });
  } catch (e) { res.setStatusCode(500); res.setBody({ error: String(e.message || e), ms: Date.now() - t0, mem: meminfo() }); }
  return res;
}
module.exports = { handle };
