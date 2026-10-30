// Bake-off of shortlisted GGUF models on llama.cpp's llama-server, one CPU thread, same flags as the Twilio
// deployment. Measures load time, prompt/generation speed and peak RSS, and runs three game prompts:
// an opponent turn (thought + shot), a reply to a taunt, and a puzzle design. Speeds are converted to a
// Twilio estimate using Falcon-H1-Tiny-90M, which was measured both here and on Twilio (llama.cpp b11976).
// Usage: LLAMA_SERVER=/path/llama-server node scripts/bench-shortlist.cjs [model.gguf ...]
const { spawn, spawnSync } = require('child_process');
const path = require('path');

const SERVER = process.env.LLAMA_SERVER || 'llama-server';
const TWILIO_FALCON = { promptPerSec: 67, genPerSec: 24 }; // measured on Twilio, Falcon-H1-Tiny-90M Q4_K_M, 1 thread
const MODELS = process.argv.slice(2).length ? process.argv.slice(2) : [
  'hf/falcon-tiny-gguf/Falcon-H1-Tiny-90M-Instruct-Q4_K_M.gguf',
  'hf/shortlist/granite-4.0-350m-Q4_K_M.gguf',
  'hf/shortlist/granite-4.0-h-350m-Q4_K_M.gguf',
  'hf/shortlist/Qwen3-0.6B-Q4_K_M.gguf',
];

const NOTEBOOK = 'Notebook:\nTarget: 440 px left, 40 px higher. Wind: 3 left.\nShot 1: angle 50, power 60 -> landed 35 px short\nShot 2: angle 50, power 68 -> landed 12 px long\nYour next shot?';
const TASKS = [
  {
    name: 'opponent',
    maxTokens: 48,
    messages: [
      { role: 'system', content: 'You are the AI gunner in an artillery game. Reply in exactly two lines:\nThought: <one short sentence about what to adjust>\nShot: angle <0-90>, power <0-100>' },
      { role: 'user', content: NOTEBOOK },
    ],
    // Shot 1 was short at power 60 and shot 2 long at 68, so a sensible next power is strictly between.
    check: (t) => {
      const m = /angle\D*(\d+)\D+power\D*(\d+)/i.exec(t);
      if (!m) return 'no shot';
      const power = Number(m[2]);
      return power > 60 && power < 68 ? 'good shot' : `power ${power} not between 60 and 68`;
    },
  },
  {
    name: 'taunt',
    maxTokens: 40,
    messages: [
      { role: 'system', content: 'You are Pip, the cheerful AI opponent in an artillery game. Game state: your last two shots missed (35 px short, then 12 px long); the player hit you once; you have 2 of 3 health. Reply with one short, playful sentence that is true to the game state.' },
      { role: 'user', content: "Ha! You'll never hit me behind this hill." },
    ],
    check: (t) => (/\b(hit you|got you|direct hit|i won|you lost)\b/i.test(t) ? 'claims a hit that did not happen' : 'ok'),
  },
  {
    name: 'puzzle',
    maxTokens: 160,
    messages: [
      { role: 'system', content: 'Design a puzzle for a Rube Goldberg physics game. Allowed parts: ball, ramp, bucket, balloon, rope, trampoline, fan, candle. Output only JSON: {"goal": string, "fixed": [{"part": string, "x": 0-20, "y": 0-12}], "bin": [string]}' },
      { role: 'user', content: 'Puzzle 3 of the campaign: easy, 4 to 6 parts in total.' },
    ],
    check: (t) => {
      try {
        const j = JSON.parse(t.slice(t.indexOf('{'), t.lastIndexOf('}') + 1));
        return j.goal && Array.isArray(j.fixed) && Array.isArray(j.bin) ? 'valid JSON' : 'JSON missing fields';
      } catch {
        return 'invalid JSON';
      }
    },
  },
];

const rssMB = (pid) => Number(spawnSync('ps', ['-o', 'rss=', '-p', String(pid)], { encoding: 'utf8' }).stdout.trim() || 0) / 1024;

async function runModel(model, port, calib) {
  const t0 = Date.now();
  const child = spawn(SERVER, ['-m', model, '--host', '127.0.0.1', '--port', String(port), '-ngl', '0', '-t', '1', '-tb', '1',
    '-c', '2048', '-b', '128', '-ub', '128', '-np', '1', '--no-warmup', '--jinja'], { stdio: 'ignore' });
  let peak = 0;
  const sampler = setInterval(() => { peak = Math.max(peak, rssMB(child.pid)); }, 100);
  const base = `http://127.0.0.1:${port}`;
  for (;;) {
    try { if ((await fetch(`${base}/health`)).ok) break; } catch {}
    if (Date.now() - t0 > 60000) throw new Error(`${model} did not start`);
    await new Promise((r) => setTimeout(r, 100));
  }
  const loadMs = Date.now() - t0;
  const variants = /qwen3/i.test(model) ? [{ label: 'no-think', thinking: false }, { label: 'think', thinking: true }] : [{ label: '', thinking: null }];
  const results = [];
  for (const v of variants) {
    for (const task of TASKS) {
      const body = { messages: task.messages, max_tokens: v.thinking ? task.maxTokens + 200 : task.maxTokens, temperature: 0.3, top_k: 20, seed: 7, cache_prompt: false };
      if (v.thinking !== null) body.chat_template_kwargs = { enable_thinking: v.thinking };
      const t = Date.now();
      const j = await (await fetch(`${base}/v1/chat/completions`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json();
      const msg = j.choices?.[0]?.message || {};
      const text = (msg.content || '').trim();
      results.push({
        task: task.name + (v.label ? ` (${v.label})` : ''), wallMs: Date.now() - t, promptTokens: j.usage?.prompt_tokens, outTokens: j.usage?.completion_tokens,
        promptPerSec: j.timings?.prompt_per_second, genPerSec: j.timings?.predicted_per_second, check: task.check(text), text, thinking: (msg.reasoning_content || '').trim(),
      });
    }
  }
  clearInterval(sampler);
  child.kill();
  await new Promise((r) => setTimeout(r, 500));
  return { model: path.basename(model), loadMs, peakMB: Math.round(peak), results };
}

(async () => {
  let calib = null;
  let port = 8600;
  for (const model of MODELS) {
    const r = await runModel(model, port++, calib);
    const avg = (k) => r.results.reduce((s, x) => s + (x[k] || 0), 0) / r.results.length;
    const mac = { promptPerSec: avg('promptPerSec'), genPerSec: avg('genPerSec') };
    if (!calib && /falcon/i.test(model)) calib = { prompt: TWILIO_FALCON.promptPerSec / mac.promptPerSec, gen: TWILIO_FALCON.genPerSec / mac.genPerSec };
    console.log(`\n=== ${r.model} | load ${r.loadMs} ms | peak RSS ${r.peakMB} MB | Mac: prompt ${mac.promptPerSec.toFixed(0)} tok/s, gen ${mac.genPerSec.toFixed(0)} tok/s`);
    if (calib) {
      const tw = { p: mac.promptPerSec * calib.prompt, g: mac.genPerSec * calib.gen };
      console.log(`    Twilio estimate: prompt ${tw.p.toFixed(0)} tok/s, gen ${tw.g.toFixed(1)} tok/s`);
      for (const x of r.results) x.twilioMs = Math.round(((x.promptTokens || 0) / tw.p + (x.outTokens || 0) / tw.g) * 1000);
    }
    for (const x of r.results) {
      console.log(`  [${x.task}] ${x.promptTokens}+${x.outTokens} tok, Mac ${x.wallMs} ms${x.twilioMs ? `, Twilio ~${(x.twilioMs / 1000).toFixed(1)} s` : ''} | ${x.check}`);
      if (x.thinking) console.log(`     think: ${JSON.stringify(x.thinking.slice(0, 220))}`);
      console.log(`     -> ${JSON.stringify(x.text.slice(0, 300))}`);
    }
  }
})();
