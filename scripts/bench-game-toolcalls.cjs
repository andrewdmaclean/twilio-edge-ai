// Matched local comparison: official native Needle 3 vs LFM2.5-350M via llama.cpp API.
// Requires llamafile running at LLAMA_URL (default http://127.0.0.1:8092).
process.env.NEEDLE_TELEMETRY = '0';
const fs = require('node:fs');
const os = require('node:os');
const { create } = require('../functions/lib/needle.private');
const spec = require('../experiments/twilio-sequential/game-tools.cjs');
const cases = require('./fixtures/game-toolcalls.json');
const url = process.env.LLAMA_URL || 'http://127.0.0.1:8092';
const out = process.env.RESULTS || 'docs/benchmarks/game-toolcalls-local.jsonl';
const tools = game => spec.tools(game).map(t => ({
  type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters },
}));
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(k => [k, canonical(value[k])]));
  return value;
}
const same = (a, b) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
async function lfm(text, game) {
  const response = await fetch(`${url}/v1/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ messages: [{ role: 'system', content: spec.system }, { role: 'user', content: text }],
      tools: tools(game), tool_choice: 'auto', max_tokens: 64, temperature: 0.1, top_k: 20, repeat_penalty: 1.05 }) });
  const body = await response.json();
  if (!response.ok) throw new Error(JSON.stringify(body));
  const call = body.choices?.[0]?.message?.tool_calls?.[0]?.function;
  return { call: call ? { name: call.name, arguments: typeof call.arguments === 'string' ? JSON.parse(call.arguments) : call.arguments } : null,
    raw: body.choices?.[0]?.message, timings: body.timings };
}
function needle(text, game, engine) {
  const result = engine.complete(text, 96);
  const call = result.function_calls?.[0];
  return { call: call ? { name: call.name, arguments: call.arguments } : null, raw: result };
}
function evaluate(call, item) {
  return (call?.name || null) === item.name && same(call?.arguments || {}, item.args);
}
(async () => {
  const lib = process.env.NEEDLE_LIB || `${os.homedir()}/.cache/cactus-needle/v3/3.3.3/libneedle.dylib`;
  const models = {};
  let rows = [];
  for (const game of (process.env.GAME ? [process.env.GAME] : ['tanks', 'machine'])) {
    const engine = create({ libPath: lib, modelBytes: fs.readFileSync('hf/needle3.cact'), tools: spec.tools(game), system: spec.system });
    for (const model of ['needle', 'lfm']) {
      for (const item of cases.filter(x => x.game === game)) {
        const start = performance.now();
        const result = model === 'needle' ? needle(item.text, game, engine) : await lfm(item.text, game);
        const row = { model, game, text: item.text, expected: { name: item.name, arguments: item.args },
          actual: result.call, correct: evaluate(result.call, item), ms: Math.round(performance.now() - start),
          ...(model === 'needle' ? { confidence: result.raw.confidence, ungrounded: result.raw.validation?.ungrounded } : { timings: result.timings }) };
        rows.push(row); console.log(JSON.stringify(row));
      }
    }
  }
  fs.appendFileSync(out, rows.map(r => JSON.stringify(r)).join('\n') + '\n');
  for (const model of ['needle','lfm']) {
    const subset = rows.filter(r => r.model === model);
    models[model] = { correct: subset.filter(r => r.correct).length, total: subset.length,
      byGame: Object.fromEntries(['tanks','machine'].map(game => { const g = subset.filter(r => r.game === game); return [game, `${g.filter(x => x.correct).length}/${g.length}`]; })) };
  }
  console.log(JSON.stringify({ summary: models, results: out }));
})().catch(error => { console.error(error.stack || error); process.exitCode = 1; });
