// Native tool calling (llama-server --jinja, OpenAI `tools`) on the system-prompt-bench tool-routing messages. Each
// model uses its own chat template's tool format. Scores the tool, the order number and the callback time like
// system-prompt-bench (unused arguments must be absent). CPU, 1 thread; the shared system prompt and tool list are
// cached once, so the timed part is what each new message costs. Granite's speed here vs on Twilio (~30 prompt and
// ~6.5 generated tokens/s) scales the times to Twilio estimates.
// Usage: node bench.cjs LLAMA_SERVER MODEL.gguf [MODEL.gguf ...]
const fs = require('node:fs'), path = require('node:path'), { spawn } = require('node:child_process');
const { TASKS } = require('../system-prompt-bench/tasks.cjs');
const [runtime, ...models] = process.argv.slice(2);
const TWILIO = { prompt: 30, gen: 6.5 };
const SYSTEM = 'You are a customer support assistant for an online store. If a tool fits the customer\'s message, call it. Otherwise reply in one short sentence.';
const TOOLS = [
  { type: 'function', function: { name: 'lookup_order', description: 'Look up the status of a customer\'s order.',
    parameters: { type: 'object', properties: { order_id: { type: 'string', description: 'The order number exactly as the customer wrote it.' } }, required: ['order_id'] } } },
  { type: 'function', function: { name: 'schedule_callback', description: 'Schedule a phone call back to the customer.',
    parameters: { type: 'object', properties: { when: { type: 'string', description: 'When they want the call, in their words.' } }, required: ['when'] } } },
  { type: 'function', function: { name: 'transfer_to_human', description: 'Transfer the customer to a human agent.', parameters: { type: 'object', properties: {} } } },
];
const norm = v => (typeof v === 'string' ? v.trim().toLowerCase().replace(/^#/, '') : v);
const median = xs => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor((s.length - 1) / 2)]; };

async function run(model, port) {
  const base = `http://127.0.0.1:${port}`;
  const server = spawn(runtime, ['-m', model, '--port', String(port), '-t', '1', '-tb', '1', '-ngl', '0', '-np', '1', '-c', '4096', '--jinja', '--no-warmup'], { stdio: 'ignore' });
  const chat = async content => { const r = await fetch(base + '/v1/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content }], tools: TOOLS, temperature: 0, max_tokens: 80, cache_prompt: true,
      chat_template_kwargs: { enable_thinking: false } }), signal: AbortSignal.timeout(60000) }); if (!r.ok) throw new Error(`${r.status} ${await r.text()}`); return r.json(); };
  try {
    for (let i = 0; ; i++) { try { if ((await fetch(base + '/health')).ok) break; } catch {} if (i > 300) throw new Error('server did not start'); await new Promise(r => setTimeout(r, 200)); }
    await chat('hello'); // caches the system prompt and tool list
    const rows = [];
    for (const [input, gold] of TASKS.find(t => t.id === 'tool-routing').cases) {
      const t = Date.now(), r = await chat(input), ms = Date.now() - t;
      const call = r.choices[0].message.tool_calls?.[0]?.function;
      let args = {}; try { args = call ? JSON.parse(call.arguments || '{}') : {}; } catch { args = { _unparsed: call.arguments }; }
      const out = { tool: call ? call.name : 'none', order_id: args.order_id ?? null, when: args.when ?? null };
      const ok = { tool: out.tool === gold.tool, order_id: norm(out.order_id) === norm(gold.order_id),
        when: gold.when === null ? out.when === null : typeof out.when === 'string' && norm(out.when).includes(norm(gold.when)) };
      process.stderr.write(`  ${path.basename(model)}: ${ms} ms ${JSON.stringify(out)}\n`);
      rows.push({ input, gold, out, text: r.choices[0].message.content, ms, timings: r.timings, fields: Object.values(ok).filter(Boolean).length, toolRight: ok.tool });
    }
    return rows;
  } finally { server.kill(); }
}

async function main() {
  const results = {};
  for (const [i, m] of models.entries()) results[path.basename(m, '.gguf')] = await run(m, 8120 + i); // own port each: a stopping server can still answer
  const granite = Object.entries(results).find(([n]) => /granite/i.test(n))?.[1];
  const gTps = granite && { prompt: median(granite.map(r => r.timings.prompt_per_second)), gen: median(granite.map(r => r.timings.predicted_per_second)) };
  fs.writeFileSync(path.join(__dirname, 'results.json'), JSON.stringify({ createdAt: new Date().toISOString(), system: SYSTEM, tools: TOOLS, graniteMacTps: gTps, results }, null, 1) + '\n');
  console.log('model'.padEnd(34), 'right tool'.padEnd(12), 'all fields'.padEnd(12), 'exact'.padEnd(8), 'per message here', gTps ? '  -> Twilio (est.)' : '');
  for (const [name, rows] of Object.entries(results)) {
    const est = gTps && median(rows.map(r => r.timings.prompt_ms * gTps.prompt / TWILIO.prompt + r.timings.predicted_ms * gTps.gen / TWILIO.gen));
    console.log(name.padEnd(34), `${rows.filter(r => r.toolRight).length}/10`.padEnd(12), `${rows.reduce((a, r) => a + r.fields, 0)}/30`.padEnd(12),
      `${rows.filter(r => r.fields === 3).length}/10`.padEnd(8), `${median(rows.map(r => r.ms))} ms (${median(rows.map(r => r.timings.prompt_n))} new prompt, ${median(rows.map(r => r.timings.predicted_n))} generated tokens)`,
      est ? `  ~${(est / 1000).toFixed(1)} s` : '');
  }
  if (gTps) console.log(`Granite here: ${Math.round(gTps.prompt)} prompt / ${Math.round(gTps.gen)} generated tokens/s (Twilio ~${TWILIO.prompt} / ~${TWILIO.gen}).`);
}
main().catch(e => { console.error(e); process.exitCode = 1; });
