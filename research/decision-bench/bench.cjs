// Can a decision model (llama-server /v1/systemone) do the choice and yes/no fields that base Granite-4.0-350M got
// wrong in system-prompt-bench? Same test messages and answers; Granite's scores are read from its results.json.
// Runs on the CPU with 1 thread, like a Twilio Function. With a Granite model it also measures how fast Granite reads
// a prompt here, so the times can be scaled to Twilio (where Granite reads ~30 prompt tokens/s).
// Usage: node bench.cjs LLAMA_SERVER DECISION.gguf [GRANITE.gguf]
const fs = require('node:fs'), path = require('node:path'), { spawn, execFileSync } = require('node:child_process');
const { TASKS } = require('../system-prompt-bench/tasks.cjs');
const { QUESTIONS, questionsFor } = require('./questions.cjs');
const [runtime, model, granite] = process.argv.slice(2);
const TWILIO_GRANITE_PROMPT_TPS = 30, STYLES = ['labels', 'described', 'full'];

const post = async (base, route, body) => { const r = await fetch(base + route, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(`${route} ${r.status} ${await r.text()}`); return r.json(); };
const median = xs => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor((s.length - 1) / 2)] : NaN; };
const norm = v => (typeof v === 'string' ? v.trim().toLowerCase() : v);
const rssMb = pid => Math.round(Number(execFileSync('ps', ['-o', 'rss=', '-p', String(pid)]).toString().trim()) / 1024);

async function withServer(gguf, port, fn) {
  const server = spawn(runtime, ['-m', gguf, '--port', String(port), '-t', '1', '-tb', '1', '-ngl', '0', '-np', '1', '-c', '2048', '--no-warmup'], { stdio: 'ignore' });
  const base = `http://127.0.0.1:${port}`;
  try {
    for (let i = 0; ; i++) { try { if ((await fetch(base + '/health')).ok) break; } catch {} if (i > 300) throw new Error('server did not start'); await new Promise(r => setTimeout(r, 200)); }
    return await fn(base, server.pid);
  } finally { server.kill(); }
}

// Granite's per-field results on the same fields, from system-prompt-bench.
function graniteScores() {
  const { rows } = JSON.parse(fs.readFileSync(path.join(__dirname, '../system-prompt-bench/results.json'), 'utf8'));
  const out = {};
  for (const [taskId, qs] of Object.entries(QUESTIONS)) for (const mode of ['enforced-json', 'balanced-examples']) {
    const r = rows.filter(x => x.task === taskId && x.mode === mode), keys = Object.keys(qs);
    const ok = r.map(x => keys.filter(k => x.out && norm(x.out[k]) === norm(x.gold[k])).length);
    out[`${taskId}|${mode}`] = { fields: ok.reduce((a, b) => a + b, 0), total: r.length * keys.length, exact: ok.filter(n => n === keys.length).length, cases: r.length };
  }
  return out;
}

async function main() {
  const rows = [];
  const decision = await withServer(model, 8112, async (base, pid) => {
    const info = (await (await fetch(base + '/v1/models')).json()).data[0];
    await post(base, '/v1/systemone', { state: 'hello', questions: { q: { type: 'noul', instructions: 'Is this a greeting?' } } }); // first call, untimed
    for (const task of TASKS.filter(t => QUESTIONS[t.id])) for (const style of STYLES) for (const [input, goldAll] of task.cases) {
      const questions = questionsFor(task.id, style), t = Date.now();
      const r = await post(base, '/v1/systemone', { state: input, questions });
      const ms = Date.now() - t, out = {}, detail = {};
      for (const [k, a] of Object.entries(r.answers)) {
        out[k] = a.type === 'noul' ? a.noul >= 0.5 : a.choice;
        detail[k] = a.type === 'noul' ? Number(a.noul.toFixed(3)) : Object.fromEntries(Object.entries(a.probabilities).map(([o, p]) => [o, Number(p.toFixed(3))]));
      }
      const gold = Object.fromEntries(Object.keys(questions).map(k => [k, goldAll[k]]));
      const fields = Object.keys(gold).filter(k => norm(out[k]) === norm(gold[k])).length;
      rows.push({ task: task.id, style, input, gold, out, detail, ms, inputTokens: r.usage?.input_tokens, questions: Object.keys(questions).length, fields, total: Object.keys(gold).length });
    }
    return { arch: info.architecture, params: info.meta?.n_params, rssMb: rssMb(pid) };
  });

  // How fast Granite reads a prompt on this machine with the same settings, to scale times to Twilio.
  let graniteCpu = null;
  if (granite) graniteCpu = await withServer(granite, 8113, async (base, pid) => {
    const task = TASKS.find(t => t.id === 'support-triage'), rates = [];
    for (const [input] of task.cases.slice(0, 5)) {
      const messages = [{ role: 'system', content: task.system }, ...task.examples.flatMap(([u, a]) => [{ role: 'user', content: u }, { role: 'assistant', content: JSON.stringify(a) }]), { role: 'user', content: input }];
      const { prompt } = await post(base, '/apply-template', { messages });
      const r = await post(base, '/completion', { prompt, n_predict: 1, temperature: 0, cache_prompt: false });
      rates.push({ tps: r.timings.prompt_per_second, n: r.timings.prompt_n });
    }
    return { promptTps: median(rates.map(r => r.tps)), promptTokens: median(rates.map(r => r.n)), rssMb: rssMb(pid) };
  });
  const scale = graniteCpu ? graniteCpu.promptTps / TWILIO_GRANITE_PROMPT_TPS : null;

  const g = graniteScores();
  const name = path.basename(model, '.gguf');
  fs.writeFileSync(path.join(__dirname, `results-${name}.json`), JSON.stringify({ createdAt: new Date().toISOString(), model: path.basename(model), decision, graniteCpu, rows }, null, 1) + '\n');

  const pct = (a, b) => `${a}/${b} (${Math.round(100 * a / b)}%)`;
  console.log(`\n${name}: ${decision.params} params, Mac RSS ${decision.rssMb} MB${graniteCpu ? ` (Granite on the same settings: ${graniteCpu.rssMb} MB)` : ''}`);
  console.log('\nFields right'.padEnd(30), 'Granite JSON'.padEnd(16), 'Granite +ex.'.padEnd(16), 'labels'.padEnd(16), 'described'.padEnd(16), 'full');
  for (const taskId of Object.keys(QUESTIONS)) {
    const d = s => { const r = rows.filter(x => x.task === taskId && x.style === s); return pct(r.reduce((a, x) => a + x.fields, 0), r.reduce((a, x) => a + x.total, 0)); };
    const gg = m => pct(g[`${taskId}|${m}`].fields, g[`${taskId}|${m}`].total);
    console.log(taskId.padEnd(29), gg('enforced-json').padEnd(16), gg('balanced-examples').padEnd(16), d('labels').padEnd(16), d('described').padEnd(16), d('full'));
  }
  const tot = f => { const r = rows.filter(f); return pct(r.reduce((a, x) => a + x.fields, 0), r.reduce((a, x) => a + x.total, 0)); };
  const gt = m => { const v = Object.entries(g).filter(([k]) => k.endsWith(m)).map(([, v]) => v); return pct(v.reduce((a, x) => a + x.fields, 0), v.reduce((a, x) => a + x.total, 0)); };
  console.log('ALL'.padEnd(29), gt('enforced-json').padEnd(16), gt('balanced-examples').padEnd(16), tot(x => x.style === 'labels').padEnd(16), tot(x => x.style === 'described').padEnd(16), tot(x => x.style === 'full'));

  console.log('\nSpeed (1 CPU thread, full style)');
  for (const taskId of Object.keys(QUESTIONS)) {
    const r = rows.filter(x => x.task === taskId && x.style === 'full'), ms = median(r.map(x => x.ms));
    console.log(`  ${taskId.padEnd(18)} ${r[0].questions} question(s), ~${median(r.map(x => x.inputTokens))} tokens: ${ms} ms here${scale ? `, ~${Math.round(ms * scale)} ms on Twilio (est.)` : ''}`);
  }
  if (graniteCpu) console.log(`  Granite here reads ${Math.round(graniteCpu.promptTps)} prompt tokens/s (Twilio: ~${TWILIO_GRANITE_PROMPT_TPS}), so Twilio times are ~${scale.toFixed(1)}x these.`);
}
main().catch(e => { console.error(e); process.exitCode = 1; });
