// Temporary test: native llama.cpp llama-server + a GGUF model, both fetched from helper Services' public assets
// into /tmp on a cold start, then run as a background llama-server that survives warm calls.
// ?phase=load | chat (default chat; chat loads first if needed). Returns timings and memory.
const fs = require('fs');
const { spawn } = require('child_process');
const { pipeline } = require('stream/promises');
const { Readable } = require('stream');
const zlib = require('zlib');

const PORT = 8091;
const BASE = `http://127.0.0.1:${PORT}`;
let server = null;
let info = null;

// RSS of this Node process plus the llama-server child, from /proc (Linux) - the number the 512 MB limit applies to.
function memMB() {
  const rss = (pid) => {
    try { return Number(/VmRSS:\s+(\d+)/.exec(fs.readFileSync(`/proc/${pid}/status`, 'utf8'))[1]) / 1024; } catch { return 0; }
  };
  const node = rss('self');
  const child = server ? rss(server.pid) : 0;
  return { nodeMB: Math.round(node), serverMB: Math.round(child), totalMB: Math.round(node + child) };
}

async function download(url, dest) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  await pipeline(Readable.fromWeb(r.body), fs.createWriteStream(dest, { flags: 'a' }));
}

// Chunks of one file are appended in order; different files download in parallel.
async function fetchFile(urls, dest) {
  fs.rmSync(dest, { force: true });
  for (const u of urls) await download(u, dest);
}

// System libraries llama-server links against that we do not ship; reported so a missing one is obvious.
const SYSTEM_LIBS = ['libstdc++.so.6', 'libgcc_s.so.1', 'libgomp.so.1', 'libssl.so.3', 'libcrypto.so.3'];
const LIB_DIRS = ['/lib64', '/usr/lib64', '/lib', '/usr/lib', '/lib/x86_64-linux-gnu', '/usr/lib/x86_64-linux-gnu'];
function systemLibs() {
  return Object.fromEntries(SYSTEM_LIBS.map((l) => [l, LIB_DIRS.find((d) => fs.existsSync(`${d}/${l}`)) || null]));
}

async function gunzipTo(url, dest) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  await pipeline(Readable.fromWeb(r.body), zlib.createGunzip(), fs.createWriteStream(dest));
}

async function ensureServer() {
  if (server) return false;
  const a = Runtime.getAssets();
  const m = JSON.parse(fs.readFileSync(a['/manifest.json'].path, 'utf8'));
  const libs = systemLibs();
  const t0 = Date.now();
  fs.mkdirSync('/tmp/llama', { recursive: true });
  await Promise.all([
    ...m.bundle.map((b) => gunzipTo(b.url, `/tmp/llama/${b.name}`)),
    fetchFile(m.model, '/tmp/model.gguf'),
  ]);
  fs.chmodSync('/tmp/llama/llama-server', 0o755);
  const fetchMs = Date.now() - t0;

  const t1 = Date.now();
  const log = fs.openSync('/tmp/llama-server.log', 'w');
  const child = spawn('/tmp/llama/llama-server', ['-m', '/tmp/model.gguf', '--host', '127.0.0.1', '--port', String(PORT),
    '-ngl', '0', '-t', String(m.threads || 1), '-tb', String(m.threads || 1), '-c', '1024', '-b', '128', '-ub', '128',
    '-np', '1', '--no-warmup'], { env: { ...process.env, LD_LIBRARY_PATH: '/tmp/llama', HOME: '/tmp', TMPDIR: '/tmp' }, stdio: ['ignore', log, log] });
  let spawnError = null;
  child.on('error', (e) => { spawnError = e; });
  child.on('exit', () => { if (server === child) server = null; });
  server = child;
  const tail = () => fs.readFileSync('/tmp/llama-server.log', 'utf8').slice(-900);
  for (;;) {
    if (spawnError) { server = null; throw spawnError; }
    if (!server) throw new Error(`llama-server exited: ${tail()} | system libs: ${JSON.stringify(libs)}`);
    try { if ((await fetch(`${BASE}/health`, { signal: AbortSignal.timeout(500) })).ok) break; } catch {}
    if (Date.now() - t1 > 8500) throw new Error(`llama-server not healthy after 8.5 s: ${tail()}`);
    await new Promise((r) => setTimeout(r, 100));
  }
  const cpuLine = /CPU : ([^\n]+)/.exec(tail());
  info = { runtime: 'llama.cpp ' + m.build, model: m.name, fetchMs, startMs: Date.now() - t1, modelMB: +(fs.statSync('/tmp/model.gguf').size / 1e6).toFixed(1), systemLibs: libs, cpuFeatures: cpuLine && cpuLine[1].slice(0, 200) };
  return true;
}

function reply(body) {
  const res = new Twilio.Response();
  res.appendHeader('Content-Type', 'application/json');
  res.setBody(JSON.stringify(body));
  console.log(JSON.stringify(body));
  return res;
}

exports.handler = async (context, event) => {
  if (!context.PROBE_KEY || event.key !== context.PROBE_KEY) return reply({ error: 'forbidden' });
  const started = Date.now();
  const phase = event.phase || 'chat';
  try {
    const cold = await ensureServer();
    const out = { phase, cold, ...info };
    if (phase === 'chat') {
      const t = Date.now();
      const r = await fetch(`${BASE}/v1/chat/completions`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(8000),
        body: JSON.stringify({
          messages: [
            { role: 'system', content: 'You are Pip, the cheerful AI gunner of an artillery tank in a game. Speak in one short sentence about your own shots.' },
            { role: 'user', content: event.say || 'Your last shot landed 35 px short and the wind is blowing left. What will you do now?' },
          ],
          max_tokens: Number(event.tokens || 32), temperature: 0.3, top_k: 20, repeat_penalty: 1.2, cache_prompt: false,
        }),
      });
      const j = await r.json();
      Object.assign(out, { chatMs: Date.now() - t, text: j.choices?.[0]?.message?.content, usage: j.usage, timings: j.timings && { promptMs: Math.round(j.timings.prompt_ms), genMs: Math.round(j.timings.predicted_ms), tokPerSec: +j.timings.predicted_per_second?.toFixed(1) } });
    }
    return reply({ ...out, totalMs: Date.now() - started, ...memMB() });
  } catch (e) {
    return reply({ phase, error: String(e.stack || e).slice(0, 900), totalMs: Date.now() - started, ...memMB() });
  }
};
