// Temporary test Function: one llama-server with Granite-4.0-350M and the game LoRA adapters, chosen per request.
// Weights, adapters and the llama.cpp bundle are protected assets of this Service; a short-lived child process
// downloads them (loader), so download buffers never stay in this process's memory.
// Phases (each one call, under 10 s): load (part=0|1), start (setup, threads, ctx, ub, mmap), warm/case (POST JSON case).
const fs = require('fs');
const { spawn } = require('child_process');
const { runCase } = require(Runtime.getFunctions()['run-case'].path);

const PORT = 8092, BASE = `http://127.0.0.1:${PORT}`;
const ADAPTERS = ['commands', 'twill', 'designer']; // global ids 0, 1, 2 (match cases.cjs)
const SETUPS = {
  tanks: { adapters: [0, 1], slots: ['command:tanks', 'twill'] },
  machine: { adapters: [0, 2], slots: ['command:machine', 'designer'] },
};
let server = null, setup = null, startInfo = null;

function mem() {
  const read = (pid) => { try { const s = fs.readFileSync(`/proc/${pid}/status`, 'utf8'); const n = (k) => Math.round(Number(new RegExp(k + ':\\s+(\\d+)').exec(s)[1]) / 1024); return { rss: n('VmRSS'), peak: n('VmHWM') }; } catch { return { rss: 0, peak: 0 }; } };
  const info = (() => { try { const s = fs.readFileSync('/proc/meminfo', 'utf8'); const n = (k) => Math.round(Number(new RegExp(k + ':\\s+(\\d+)').exec(s)[1]) / 1024); return { availableMB: n('MemAvailable'), cachedMB: n('Cached') }; } catch { return {}; } })();
  const node = read('self'), child = server ? read(server.pid) : { rss: 0, peak: 0 };
  return { nodeMB: node.rss, serverMB: child.rss, totalMB: node.rss + child.rss, serverPeakMB: child.peak, nodePeakMB: node.peak, ...info };
}
function runLoader(context, part) {
  return new Promise((resolve, reject) => {
    const env = { PATH: process.env.PATH, DOMAIN_NAME: context.DOMAIN_NAME, AUTH_TOKEN: context.AUTH_TOKEN, MANIFEST: Runtime.getAssets()['/manifest.json'].path };
    const child = spawn(process.execPath, ['--max-old-space-size=64', Runtime.getFunctions()['loader'].path, String(part)], { env, stdio: ['ignore', 'ignore', 'pipe'] });
    let err = ''; child.stderr.on('data', (d) => { err += d; });
    child.on('error', reject);
    child.on('exit', (code) => code === 0 ? resolve() : reject(new Error(`loader ${part} exited ${code}: ${err.slice(-500)}`)));
  });
}

async function start(context, event) {
  const chosen = SETUPS[event.setup];
  if (!chosen) throw new Error('unknown setup');
  if (server) { server.kill('SIGKILL'); server = null; await new Promise((r) => setTimeout(r, 300)); }
  const t0 = Date.now();
  await runLoader(context, 'join');
  const joinMs = Date.now() - t0, t1 = Date.now();
  const threads = String(event.threads || 1), ctx = Number(event.ctx || 384), ub = String(event.ub || 64);
  const args = ['-m', '/tmp/model.gguf', '--host', '127.0.0.1', '--port', String(PORT), '-ngl', '0', '-t', threads, '-tb', threads,
    '-np', String(chosen.slots.length), '-c', String(ctx * chosen.slots.length), '-b', ub, '-ub', ub, '--no-warmup',
    ...(event.mmap === '0' ? ['--no-mmap'] : []),
    '--lora', chosen.adapters.map((a) => `/tmp/${ADAPTERS[a]}.gguf`).join(','), '--lora-init-without-apply'];
  const log = fs.openSync('/tmp/llama-server.log', 'w');
  const child = spawn('/tmp/llama/llama-server', args, { env: { PATH: process.env.PATH, LD_LIBRARY_PATH: '/tmp/llama', HOME: '/tmp', TMPDIR: '/tmp' }, stdio: ['ignore', log, log] });
  child.on('exit', () => { if (server === child) server = null; });
  server = child; setup = event.setup;
  const tail = () => fs.readFileSync('/tmp/llama-server.log', 'utf8').slice(-700);
  for (;;) {
    if (!server) throw new Error('llama-server exited: ' + tail());
    try { if ((await fetch(`${BASE}/health`, { signal: AbortSignal.timeout(500) })).ok) break; } catch {}
    if (Date.now() - t1 > 8000) throw new Error('not healthy after 8 s: ' + tail());
    await new Promise((r) => setTimeout(r, 100));
  }
  startInfo = { setup, joinMs, startMs: Date.now() - t1, settings: { threads, ctx, ub, mmap: event.mmap !== '0' } };
  return startInfo;
}

const slotFor = (c) => SETUPS[setup].slots.indexOf(c.task === 'command' ? `command:${c.game}` : c.task);

// Warm: process the first `tokens` prompt tokens only (n_predict 0), so a long prompt can be cached across calls.
async function warm(c, tokens) {
  const post = async (route, body) => (await fetch(BASE + route, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(9000) })).json();
  const t = Date.now(), loaded = SETUPS[setup].adapters;
  const { prompt } = await post('/apply-template', { messages: c.messages, ...(c.tools ? { tools: c.tools } : {}) });
  const ids = (await post('/tokenize', { content: prompt, add_special: false, parse_special: true })).tokens;
  const r = await post('/completion', { prompt: ids.slice(0, tokens), n_predict: 0, cache_prompt: true, id_slot: slotFor(c), lora: loaded.map((a, id) => ({ id, scale: a === c.adapter ? 1 : 0 })) });
  return { warmMs: Date.now() - t, promptTokens: ids.length, processed: r.timings?.prompt_n, promptMs: Math.round(r.timings?.prompt_ms ?? 0) };
}

// Plain object body: the runtime serialises it once (setBody(JSON.stringify(...)) arrived double-encoded).
function reply(body) {
  const res = new Twilio.Response();
  res.appendHeader('Content-Type', 'application/json');
  res.setBody(body);
  console.log(JSON.stringify(body).slice(0, 2000));
  return res;
}

exports.handler = async (context, event) => {
  if (!context.TEST_KEY || event.key !== context.TEST_KEY) return reply({ error: 'forbidden' });
  const t = Date.now(), phase = event.phase;
  try {
    let out;
    if (phase === 'load') { await runLoader(context, Number(event.part)); out = { part: Number(event.part) }; }
    else if (phase === 'start') out = await start(context, event);
    else if (phase === 'warm' || phase === 'case') {
      if (!server) throw new Error('server not running (cold container?)');
      const c = typeof event.case === 'string' ? JSON.parse(event.case) : event.case;
      if (slotFor(c) < 0 || !SETUPS[setup].adapters.includes(c.adapter)) throw new Error('case not in this setup');
      out = phase === 'warm' ? await warm(c, Number(event.tokens))
        : await runCase(BASE, c, { loaded: SETUPS[setup].adapters, slot: slotFor(c), timeoutMs: 9300, guided: event.guided !== '0' });
    } else if (phase === 'status') out = { running: Boolean(server), setup, startInfo, files: fs.existsSync('/tmp') ? fs.readdirSync('/tmp') : [] };
    else throw new Error('unknown phase');
    return reply({ phase, ...out, ms: Date.now() - t, ...mem() });
  } catch (e) {
    return reply({ phase, error: String(e.stack || e).slice(0, 900), ms: Date.now() - t, ...mem() });
  }
};
