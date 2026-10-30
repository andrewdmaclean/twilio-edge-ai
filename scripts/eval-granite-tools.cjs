// Exact-match eval of a GGUF model's native tool calling on the game-command dataset, through llama.cpp's
// OpenAI-compatible API (llama-server --jinja applies the model's own chat template, e.g. Granite's <tools>).
// Usage: LLAMA_SERVER=/path/llama-server node scripts/eval-granite-tools.cjs [model.gguf] [split]
const { spawn } = require('child_process');
const fs = require('fs');

const SERVER = process.env.LLAMA_SERVER || 'llama-server';
const MODEL = process.argv[2] || 'hf/shortlist/granite-4.0-350m-Q4_K_M.gguf';
const SPLIT = process.argv[3] || 'validation';
const PORT = 8711;
const BASE = `http://127.0.0.1:${PORT}`;

const rows = fs.readFileSync(`data/lfm-game-tools/${SPLIT}.jsonl`, 'utf8').trim().split('\n').map((l) => JSON.parse(l));

function sameCall(got, want) {
  if (!got || !want) return !got && !want;
  if (got.name !== want.name) return false;
  const a = got.arguments || {};
  const b = want.arguments || {};
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].every((k) => String(a[k]).toLowerCase() === String(b[k]).toLowerCase());
}

(async () => {
  const child = spawn(SERVER, ['-m', MODEL, '--host', '127.0.0.1', '--port', String(PORT), '-ngl', '0', '-t', '1', '-tb', '1',
    '-c', '2048', '-b', '128', '-ub', '128', '-np', '1', '--no-warmup', '--jinja'], { stdio: 'ignore' });
  for (let i = 0; ; i++) {
    try { if ((await fetch(`${BASE}/health`)).ok) break; } catch {}
    if (i > 600) throw new Error('server did not start');
    await new Promise((r) => setTimeout(r, 100));
  }
  let correct = 0;
  const promptTokens = [];
  for (const r of rows) {
    const t = Date.now();
    const j = await (await fetch(`${BASE}/v1/chat/completions`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
      messages: r.messages.slice(0, -1), tools: r.tools, tool_choice: 'auto', max_tokens: 64, temperature: 0, cache_prompt: true }) })).json();
    const msg = j.choices?.[0]?.message || {};
    const tc = msg.tool_calls?.[0]?.function;
    let got = null;
    if (tc) {
      let args = tc.arguments;
      try { args = typeof args === 'string' ? JSON.parse(args) : args; } catch {}
      got = { name: tc.name, arguments: args };
    }
    const want = r.expected_call || null;
    const ok = sameCall(got, want);
    if (ok) correct++;
    promptTokens.push(j.usage?.prompt_tokens);
    console.log(`${ok ? '✓' : '✗'} ${String(Date.now() - t).padStart(5)} ms [${r.game}] ${JSON.stringify(r.messages[1].content)}\n    want ${JSON.stringify(want)}\n    got  ${JSON.stringify(got)}${got || !msg.content ? '' : `  text: ${JSON.stringify(msg.content.slice(0, 120))}`}`);
  }
  const sorted = promptTokens.filter(Boolean).sort((a, b) => a - b);
  console.log(`\n${MODEL.split('/').pop()} | ${SPLIT}: ${correct}/${rows.length} exact | prompt tokens median ${sorted[sorted.length >> 1]}`);
  child.kill();
  process.exit(0);
})();
