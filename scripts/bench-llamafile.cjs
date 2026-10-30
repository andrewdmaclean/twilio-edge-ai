// CPU-only GGUF comparison using llamafile and the same facts as the ONNX benchmark.
// Usage: node scripts/bench-llamafile.cjs MODEL.gguf LABEL
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const { spawn, spawnSync } = require('node:child_process');
const { once } = require('node:events');
const { narrationPrompt, narrationOrFact, rawTools, SYSTEM, plan } = require('../functions/tools/index.private');
const facts = require('./fixtures/thought-facts.json');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function run() {
  const modelFile = process.argv[2];
  const label = process.argv[3];
  if (!modelFile || !/^[a-z0-9.-]+$/i.test(label || '')) throw new Error('Provide MODEL.gguf and a simple LABEL');
  let needle, needleLoadMs;
  if (process.env.WITH_NEEDLE === '1' || process.argv.includes('--with-needle')) {
    process.env.NEEDLE_TELEMETRY = '0';
    process.env.DO_NOT_TRACK = '1';
    const t = performance.now();
    needle = require('../functions/lib/needle.private').create({
      libPath: process.env.NEEDLE_LIB || `${require('node:os').homedir()}/.cache/cactus-needle/v3/3.3.3/libneedle.dylib`,
      modelBytes: fs.readFileSync('hf/needle3.cact'), tools: rawTools(), system: SYSTEM,
    });
    needleLoadMs = performance.now() - t;
  }
  const runtime = path.resolve(process.env.LLAMAFILE || 'hf/runtime/llamafile-0.10.6-thin');
  const bind = net.createServer();
  await new Promise((resolve, reject) => { bind.once('error', reject); bind.listen(0, '127.0.0.1', resolve); });
  const port = bind.address().port;
  await new Promise((resolve) => bind.close(resolve));
  const base = `http://127.0.0.1:${port}`;
  const logfile = `docs/benchmarks/${label}.runtime.log`;
  const log = fs.openSync(logfile, 'w');
  const start = performance.now();
  const child = spawn('sh', [runtime, '-m', path.resolve(modelFile), '--server', '--host', '127.0.0.1', '--port', String(port), '--gpu', 'disable', '-ngl', '0', '-t', '1', '-tb', '1', '-c', '512', '-b', '128', '-ub', '128', '-np', '1', '--no-warmup', '--no-cache-prompt'], { detached: true, stdio: ['ignore', log, log] });
  const exited = once(child, 'exit');
  let peak = 0, applicationPeak = 0;
  function sampleMemory() {
    const ps = spawnSync('ps', ['-axo', 'pid=,ppid=,rss='], { encoding: 'utf8' });
    if (ps.status !== 0) throw new Error('Process memory sampling requires ps access');
    const rows = ps.stdout.trim().split('\n').map((line) => line.trim().split(/\s+/).map(Number));
    const ids = new Set([child.pid]);
    let changed = true;
    while (changed) { changed = false; for (const [pid, ppid] of rows) if (ids.has(ppid) && !ids.has(pid)) { ids.add(pid); changed = true; } }
    const bytes = rows.reduce((sum, [pid,,rss]) => sum + (ids.has(pid) ? rss * 1024 : 0), 0);
    peak = Math.max(peak, bytes);
    const driverRSS = (rows.find(([pid]) => pid === process.pid)?.[2] || 0) * 1024;
    applicationPeak = Math.max(applicationPeak, bytes + driverRSS);
    return bytes;
  }
  let timer;
  const print = (value) => console.log(JSON.stringify(value));
  try {
    timer = setInterval(sampleMemory, 100);
    const startupDeadline = Date.now() + 90000;
    while (true) {
      if (child.exitCode !== null || child.signalCode !== null) throw new Error(`Runtime exited; inspect ${logfile}`);
      try { if ((await fetch(`${base}/health`, { signal: AbortSignal.timeout(1000) })).ok) break; } catch {}
      if (Date.now() >= startupDeadline) throw new Error(`Startup timed out; inspect ${logfile}`);
      await sleep(200);
    }
    let tokenizerVerified;
    const verifyIndex = process.argv.indexOf('--verify-tokenizer-dir');
    const verifyDir = process.env.VERIFY_TOKENIZER_DIR || (verifyIndex >= 0 ? process.argv[verifyIndex + 1] : undefined);
    if (verifyDir) {
      const { Tokenizer } = require('@huggingface/tokenizers');
      const dir = verifyDir;
      const tokenizer = new Tokenizer(JSON.parse(fs.readFileSync(`${dir}/tokenizer.json`, 'utf8')), JSON.parse(fs.readFileSync(`${dir}/tokenizer_config.json`, 'utf8')));
      for (const content of ['Hello, hungry raccoon!', '<|im_start|>system\nYou are a raccoon.<|im_end|>\n<|im_start|>user\n鍵🦝 café\n<|im_end|>\n<|im_start|>assistant\n']) {
        const res = await fetch(`${base}/tokenize`, { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({content, add_special:false, parse_special:true}) });
        const actual = await res.json();
        const expected = tokenizer.encode(content, {add_special_tokens:false}).ids;
        if (!res.ok || JSON.stringify(actual.tokens) !== JSON.stringify(expected)) throw new Error('Converted GGUF tokenizer does not match the original tokenizer');
      }
      tokenizerVerified = true;
    }
    print({ model: label, modelFile, modelBytes: fs.statSync(modelFile).size, runtime, tokenizerVerified, withNeedle: Boolean(needle), promptStyle: process.argv.includes('--simple') ? 'simple' : 'original', needleLoadMs, driverRss: process.memoryUsage().rss, loadMs: performance.now()-start, rss: sampleMemory(), cpuThreads: 1, context: 512, thinking: false, memoryMethod: 'Process tree RSS sampled every 100 ms; may miss brief peaks; Node benchmark driver excluded.' });
    const times = [];
    for (const [index, fact] of facts.entries()) {
      let route, routeMs;
      if (needle) {
        const command = ['look at the door', 'take the key', 'use the key on the door', 'take the sandwich', 'push the chair against the fridge', 'use the broom on the sandwich', 'use the key on the sandwich', 'take the sandwich'][index];
        const startRoute = performance.now();
        route = plan(command, needle);
        routeMs = performance.now() - startRoute;
      }
      const p = process.argv.includes('--simple') ? {
        system: 'You are a hungry raccoon sneaking around an office. Reply with one short, funny thought in first person about what just happened.',
        examples: [], user: fact,
      } : narrationPrompt(fact);
      const messages = [{ role: 'system', content: p.system }, ...p.examples.flatMap(([u,a]) => [{role:'user',content:u},{role:'assistant',content:a}]), {role:'user',content:p.user}];
      const t = performance.now();
      const response = await fetch(`${base}/v1/chat/completions`, { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({ messages, max_tokens:24, temperature:0, top_k:20, repeat_penalty:1.3, repeat_last_n:24, seed:42, cache_prompt:false, chat_template_kwargs:{enable_thinking:false}, reasoning_format:'none' }), signal: AbortSignal.timeout(30000) });
      const out = await response.json();
      if (!response.ok) throw new Error(JSON.stringify(out));
      const ms = performance.now()-t;
      const rawText = out.choices[0].message.content || '';
      const text = rawText.replace(/^<think>\s*<\/think>\s*/, '').trim();
      times.push(ms);
      print({ fact, text, rawText, route, routeMs, tokens:out.usage?.completion_tokens, promptTokens:out.usage?.prompt_tokens, stopReason:out.choices[0].finish_reason, accepted:!narrationOrFact(fact,text).usedFact, ms, rss:sampleMemory(), timings:out.timings });
    }
    times.sort((a,b)=>a-b);
    print({ model:label, medianMs:times[Math.floor(times.length/2)], maxMs:times.at(-1), sampledPeakTreeRSS:peak, sampledPeakApplicationRSS:needle ? applicationPeak : undefined, note:needle ? 'Local Mac CPU. Application peak includes Node driver, Needle and llamafile process tree, sampled every 100 ms. Facts remain the fixed benchmark fixture.' : 'Local Mac CPU. No Needle loaded. Different runtime and memory measurement from ONNX. Inspect outputs; automatic acceptance is not a quality score.' });
  } finally {
    clearInterval(timer);
    try { process.kill(-child.pid, 'SIGTERM'); } catch {}
    await exited;
    fs.closeSync(log);
  }
}
run().catch((error)=>{ console.error(error); process.exitCode=1; });
