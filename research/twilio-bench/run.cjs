// Drive the deployed benchmark Function: warm each decision model step by step, then time every test message one per
// call, then print a summary and write results-<models>.json. (Run 1, Laya English + Qwen3: see README.md.)
// Usage: node run.cjs https://<domain>/bench [models, default julia,lmul] [style, default described]
// (the key is read from .deploy/bench/.env)
const fs = require('node:fs'), path = require('node:path');
const { TASKS } = require('../system-prompt-bench/tasks.cjs');
const { QUESTIONS } = require('../decision-bench/questions.cjs');
const url = process.argv[2], models = (process.argv[3] || 'julia,lmul').split(','), style = process.argv[4] || 'described';
const key = /^BENCH_KEY=(.+)$/m.exec(fs.readFileSync(path.join(__dirname, '../../.deploy/bench/.env'), 'utf8'))[1];
const median = xs => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor((s.length - 1) / 2)]; };
const log = [];
async function call(q) {
  for (let attempt = 1; ; attempt++) {
    const t = Date.now();
    try {
      const r = await fetch(`${url}?${new URLSearchParams({ key, ...q })}`, { signal: AbortSignal.timeout(20000) });
      const text = await r.text(), wall = Date.now() - t;
      let body; try { body = JSON.parse(text); } catch { body = { error: `not JSON (${r.status}): ${text.slice(0, 120)}` }; }
      const entry = { q, http: r.status, wall, ...body }; log.push(entry); // body.status is the engine status
      if (r.status === 200 && !body.error) return entry;
      // An empty 200 is a Function killed for memory (research/twilio-runtime.md).
      console.log(`  ${JSON.stringify(q)} -> ${r.status} ${body.error || ''}`.slice(0, 200));
    } catch (e) { console.log(`  ${JSON.stringify(q)} -> ${e.message}`); log.push({ q, error: e.message, wall: Date.now() - t }); }
    if (attempt >= 4) throw new Error(`giving up on ${JSON.stringify(q)}`);
  }
}
async function warm(model) {
  const steps = [];
  for (let i = 0; i < 40; i++) {
    const r = await call({ model, op: 'status' });
    if (r.status?.ready) return { steps, ready: r };
    steps.push({ step: r.warming?.step, ms: r.ms, wall: r.wall, freeMB: r.mem?.availableMB });
    console.log(`  ${model} ${r.warming?.step}: ${r.ms} ms, ${r.mem?.availableMB} MB free`);
  }
  throw new Error(`${model} did not finish warming`);
}
async function batches(q, cases) {
  const rows = [];
  for (let from = 0, warming = 0; from !== null && from < cases;) {
    const r = await call({ ...q, from });
    // Twilio can send a call to another copy that is still warming up: that call does a warm-up step, so ask again.
    if (r.warming) { if (++warming > 30) throw new Error('a copy never finished warming'); console.log(`  (another copy: ${r.warming.step}, ${r.ms} ms)`); continue; }
    rows.push(...r.rows.map(x => ({ ...x, freeMB: r.mem?.availableMB, serverRssMB: r.serverRssMB }))); from = r.next;
  }
  return rows;
}
async function main() {
  const out = { createdAt: new Date().toISOString(), url: url.replace(/\/\/[^/]+/, '//<domain>') };
  out.infoCold = await call({ op: 'info' });
  out.cpu = [await call({ op: 'cpu' }), await call({ op: 'cpu' })].map(r => r.share);
  console.log(`CPU: ${out.infoCold.cpu?.model} (${out.infoCold.cpu?.cores} cores, ${out.infoCold.cpu?.flags?.join(' ')}); one-core share ${out.cpu.join(', ')}`);

  // Decision models, one message per call (max=1), so a slow message can never push a call past 10 s.
  out.models = {};
  for (const model of models) {
    console.log(`${model}: warming`);
    const m = out.models[model] = { warm: await warm(model), tasks: {} };
    for (const id of Object.keys(QUESTIONS)) m.tasks[id] = await batches({ model, op: 'decide', task: id, style, max: 1 }, TASKS.find(t => t.id === id).cases.length);
    m.info = await call({ op: 'info' });
  }
  out.log = log;
  fs.writeFileSync(path.join(__dirname, `results-${models.join('-')}.json`), JSON.stringify(out, null, 1) + '\n');

  const warmS = w => (w.steps.reduce((a, s) => a + s.wall, 0) / 1000).toFixed(1);
  for (const [model, m] of Object.entries(out.models)) {
    const all = Object.values(m.tasks).flat();
    console.log(`\n${model}: warm-up ${warmS(m.warm)} s over ${m.warm.steps.length} calls; ${all.reduce((a, r) => a + r.fields, 0)}/${all.reduce((a, r) => a + r.total, 0)} right (${style} style)`);
    for (const [id, rows] of Object.entries(m.tasks)) {
      const f = rows.reduce((a, r) => a + r.fields, 0), t = rows.reduce((a, r) => a + r.total, 0);
      console.log(`  ${id.padEnd(18)} ${f}/${t} right   median ${median(rows.map(r => r.ms))} ms, max ${Math.max(...rows.map(r => r.ms))} ms (~${median(rows.map(r => r.inputTokens))} tokens)   free ${Math.min(...rows.map(r => r.freeMB))} MB, server ${Math.max(...rows.map(r => r.serverRssMB))} MB`);
    }
  }
}
main().catch(e => { console.error(e.message); fs.writeFileSync(path.join(__dirname, 'results-partial.json'), JSON.stringify(log, null, 1)); process.exitCode = 1; });
