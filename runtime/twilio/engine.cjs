// llama-server inside a Twilio Function: a GGUF model (+ optional LoRA adapters) fetched from the Service's
// protected assets into /tmp by loader.cjs, then kept running across warm invocations. Every step fits in one
// Function call (under 10 s): load each part, join them, start, then cache each slot's prompt prefix in chunks
// (Twilio processes ~30 prompt tokens/s). State lives in this container's /tmp and process; a new container
// starts again from load 0. Measurements: research/twilio-runtime.md.
const fs = require('node:fs');
const { spawn } = require('node:child_process');
// slots: names of prompt-cache slots (one per kind of request); warm: [[slot, tokens], ...] chunks to pre-cache;
// adapters: LoRA file stems loaded from /tmp/<name>.gguf (empty for the base model).
// use({ id, args, warm, parts }) picks which model of the manifest to run: its llama-server flags, warm-up chunks and
// how many calls its download takes. A different model than the one in /tmp stops the server and starts from load 0.
function createEngine({ slots = ['main'], warm = [], adapters = [], port = 8092, contextPerSlot = 384, dir = '/tmp' } = {}) {
  const BASE = `http://127.0.0.1:${port}`;
  let server = null, healthy = false, warmed = new Set(), model = { id: null, args: [], warm, parts: 2 };
  const loads = () => Array.from({ length: model.parts }, (_, n) => `load${n}`);
  const steps = () => [...loads(), 'join', 'start', ...model.warm.map(([slot, tokens]) => `warm:${slot}:${tokens}`)];
  const extraFor = (slot, adapter = 0) => ({ ...(adapters.length ? { lora: adapters.map((_, id) => ({ id, scale: id === adapter ? 1 : 0 })) } : {}), id_slot: slots.indexOf(slot) });
  const memory = () => { try { return Math.round(Number(/MemAvailable:\s+(\d+)/.exec(fs.readFileSync('/proc/meminfo', 'utf8'))[1]) / 1024); } catch { return null; } };
  function loader(env, part) {
    return new Promise((resolve, reject) => {
      const child = spawn(process.execPath, ['--max-old-space-size=64', env.loaderPath, part], { env: { PATH: process.env.PATH, DOMAIN_NAME: env.domain, AUTH_TOKEN: env.authToken, MANIFEST: env.manifestPath, MODEL: model.id || '', PARTS: String(model.parts) }, stdio: ['ignore', 'ignore', 'pipe'] });
      let err = ''; child.stderr.on('data', d => { err += d; });
      child.on('error', reject);
      child.on('exit', code => code === 0 ? resolve() : reject(new Error(`loader ${part} failed: ${err.slice(-300)}`)));
    });
  }
  const has = f => fs.existsSync(`${dir}/${f}`);
  const last = () => `load${model.parts - 1}`;
  const done = () => steps().filter(s => s.startsWith('load')
    ? (has(`model.part${s.slice(4)}`) || has('model.gguf')) && (s !== last() || (has('llama/llama-server') && adapters.every(a => has(`${a}.gguf`))))
    : s === 'join' ? has('model.gguf') : s === 'start' ? Boolean(server) && healthy : warmed.has(s));
  function status() { const d = done(), all = steps(); return { ready: d.length === all.length, next: all.find(s => !d.includes(s)) ?? null, done: d.length, steps: all.length, model: model.id, freeMB: memory() }; }
  function use({ id, args = [], warm: plan = [], parts = 2 }) {
    let onDisk = null; try { onDisk = fs.readFileSync(`${dir}/model.id`, 'utf8'); } catch {}
    if (id !== onDisk) {
      // Another model is in /tmp: stop it and delete it first (/tmp holds one model).
      if (server) { const s = server; server = null; healthy = false; s.kill('SIGKILL'); }
      warmed = new Set();
      for (const f of fs.readdirSync(dir)) if (/^model\.(gguf|part\d+)(\.tmp)?$/.test(f)) fs.rmSync(`${dir}/${f}`, { force: true });
      fs.rmSync(`${dir}/chunks`, { recursive: true, force: true });
      fs.writeFileSync(`${dir}/model.id`, id);
    }
    model = { id, args, warm: plan, parts };
  }
  // Start llama-server (once) and wait up to 8 s for it to answer. A bigger model can take longer to load: the step
  // then fails and the next call waits on the same server, so 'start' is done only once it is healthy.
  async function start() {
    if (server && healthy) return;
    if (!server) launch();
    for (const t = Date.now(); ;) {
      if (!server) throw new Error('llama-server exited: ' + fs.readFileSync('/tmp/llama-server.log', 'utf8').slice(-300));
      try { if ((await fetch(`${BASE}/health`, { signal: AbortSignal.timeout(500) })).ok) { healthy = true; return; } } catch {}
      if (Date.now() - t > 8000) throw new Error('llama-server is still loading the model');
      await new Promise(r => setTimeout(r, 100));
    }
  }
  function launch() {
    const args = ['-m', '/tmp/model.gguf', '--host', '127.0.0.1', '--port', String(port), '-ngl', '0', '-t', '1', '-tb', '1', '-np', String(slots.length),
      '-c', String(contextPerSlot * slots.length), '-b', '64', '-ub', '64', '--no-warmup', ...model.args,
      ...(adapters.length ? ['--lora', adapters.map(a => `/tmp/${a}.gguf`).join(','), '--lora-init-without-apply'] : [])];
    const log = fs.openSync('/tmp/llama-server.log', 'w');
    const child = spawn('/tmp/llama/llama-server', args, { env: { PATH: process.env.PATH, LD_LIBRARY_PATH: '/tmp/llama', HOME: '/tmp', TMPDIR: '/tmp' }, stdio: ['ignore', log, log] });
    child.on('exit', () => { if (server === child) { server = null; healthy = false; warmed = new Set(); } });
    server = child; healthy = false;
  }
  // Cache the first `tokens` tokens of a slot's prompt, so later requests only process what changed.
  async function warmPrompt(slot, messages, tools, tokens) {
    // 8 s, so a slow first read on a freshly started model fails inside the Function's 10 s and is simply retried.
    const post = async (route, body) => (await fetch(BASE + route, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(8000) })).json();
    const { prompt } = await post('/apply-template', { messages, ...(tools ? { tools } : {}) });
    const ids = (await post('/tokenize', { content: prompt, add_special: false, parse_special: true })).tokens;
    await post('/completion', { prompt: ids.slice(0, tokens), n_predict: 0, cache_prompt: true, ...extraFor(slot) });
    return ids.length;
  }
  // Run the next unfinished step. prompts[slot]() returns { messages, tools? } for warming that slot.
  async function step(env, prompts = {}) {
    const next = status().next, all = steps();
    if (next?.startsWith('load')) await loader(env, next.slice(4));
    else if (next === 'join') await loader(env, 'join');
    else if (next === 'start') await start();
    else if (next?.startsWith('warm:')) {
      const [, slot, tokens] = next.split(':'), p = prompts[slot]?.();
      const length = p ? await warmPrompt(slot, p.messages, p.tools, Number(tokens)) : 0;
      warmed.add(next);
      // The whole prompt is cached: this slot's later chunks have nothing left to do.
      if (length <= Number(tokens)) for (const s of all) if (s.startsWith(`warm:${slot}:`)) warmed.add(s);
    }
    return { step: next, ...status() };
  }
  // The live prompt changed: its cached prefix is stale, so the warm-up steps run again.
  const resetWarm = () => { warmed = new Set(); };
  return { BASE, extraFor, status, step, resetWarm, use };
}
module.exports = { createEngine };
