// Run every task twice on base Granite-4.0-350M: prompt only (JSON parsed from free output) and prompt plus an
// enforced JSON schema (llama-server json_schema). Temperature 0. Writes results.json and prints a summary.
// Usage: node bench.cjs LLAMA_SERVER [MODEL.gguf]   (env OUT=file to write elsewhere, TASKS=id,id to run only some)
const fs = require('node:fs'), path = require('node:path'), { spawn } = require('node:child_process');
const { TASKS } = require('./tasks.cjs');
const [runtime, model = path.resolve(__dirname, '../../hf/models/granite-4.0-350m-Q4_K_M.gguf')] = process.argv.slice(2);
const PORT = 8099, BASE = `http://127.0.0.1:${PORT}`;
const post = async (route, body) => { const r = await fetch(BASE + route, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); if (!r.ok) throw new Error(`${route} ${r.status}`); return r.json(); };

// The first parseable JSON object in free output (models often wrap it in prose or code fences).
function firstJson(text) {
  for (let i = text.indexOf('{'); i >= 0; i = text.indexOf('{', i + 1))
    for (let j = text.lastIndexOf('}'); j > i; j = text.lastIndexOf('}', j - 1)) { try { const v = JSON.parse(text.slice(i, j + 1)); if (v && typeof v === 'object') return v; } catch {} }
  return null;
}
const norm = v => (typeof v === 'string' ? v.trim().toLowerCase().replace(/^#/, '') : v);
function score(task, gold, out) {
  if (!out) return { valid: false, exact: false, fields: 0, total: gold.must ? 1 : Object.keys(gold).length };
  if (gold.must) { // free-text reply: must contain the facts, under 25 words
    const reply = String(out.reply || ''), ok = gold.must.every(w => reply.toLowerCase().includes(w.toLowerCase())) && reply.split(/\s+/).filter(Boolean).length < 25;
    return { valid: typeof out.reply === 'string', exact: ok, fields: ok ? 1 : 0, total: 1 };
  }
  let fields = 0;
  for (const [k, want] of Object.entries(gold)) {
    const got = out[k];
    // Callback times are free wording: the expected words must appear.
    const ok = k === 'when' && typeof want === 'string' ? typeof got === 'string' && norm(got).includes(norm(want)) : norm(got) === norm(want) || (want === null && got === undefined);
    if (ok) fields++;
  }
  return { valid: true, exact: fields === Object.keys(gold).length, fields, total: Object.keys(gold).length };
}
async function main() {
  const server = spawn(runtime, ['-m', model, '--port', String(PORT), '-ngl', '99', '-c', '2048', '-np', '1', '--no-warmup'], { stdio: 'ignore' });
  try {
    for (let i = 0; ; i++) { try { if ((await fetch(BASE + '/health')).ok) break; } catch {} if (i > 300) throw new Error('server did not start'); await new Promise(r => setTimeout(r, 200)); }
    const rows = [];
    const only = process.env.TASKS ? process.env.TASKS.split(',') : null;
    for (const task of TASKS.filter(t => !only || only.includes(t.id))) {
      for (const [input, gold] of task.cases) {
        // Modes: prompt only; plus an enforced JSON schema; plus one worked example per possible answer.
        for (const mode of ['prompt-only', 'enforced-json', 'balanced-examples']) {
          const shots = mode === 'balanced-examples' ? [...task.examples, ...(task.balanced || [])] : task.examples;
          const messages = [{ role: 'system', content: task.system },
            ...shots.flatMap(([u, a]) => [{ role: 'user', content: u }, { role: 'assistant', content: JSON.stringify(a) }]), { role: 'user', content: input }];
          const { prompt } = await post('/apply-template', { messages });
          const t = Date.now();
          const r = await post('/completion', { prompt, n_predict: 160, temperature: 0, cache_prompt: true, ...(mode !== 'prompt-only' ? { json_schema: task.schema } : {}) });
          const raw = (r.content || '').trim(), out = mode !== 'prompt-only' ? (() => { try { return JSON.parse(raw); } catch { return null; } })() : firstJson(raw);
          rows.push({ task: task.id, mode, input, gold, raw, out, ms: Date.now() - t, tokens: r.timings?.predicted_n, ...score(task, gold, out) });
        }
      }
    }
    fs.writeFileSync(process.env.OUT || path.join(__dirname, 'results.json'), JSON.stringify({ createdAt: new Date().toISOString(), model: path.basename(model), rows }, null, 1) + '\n');
    console.log('all-correct (fields)'.padEnd(34), 'prompt only'.padEnd(16), '+ enforced JSON'.padEnd(18), '+ one example per answer');
    for (const task of TASKS.filter(t => rows.some(x => x.task === t.id))) {
      const line = mode => { const r = rows.filter(x => x.task === task.id && x.mode === mode), n = r.length, f = r.reduce((a, x) => a + x.fields, 0), t = r.reduce((a, x) => a + x.total, 0);
        return `${Math.round(100 * r.filter(x => x.exact).length / n)}% (${Math.round(100 * f / t)}%)`; };
      console.log(task.title.padEnd(34), line('prompt-only').padEnd(16), line('enforced-json').padEnd(18), task.balanced ? line('balanced-examples') : '(same)');
    }
  } finally { server.kill(); }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
