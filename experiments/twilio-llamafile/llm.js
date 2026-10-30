// Temporary test: llamafile + a GGUF model, both fetched from helper Services' public assets
// into /tmp on a cold start, then run as a background llamafile server that survives warm calls.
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

// RSS of this Node process plus the llamafile child, from /proc (Linux) - the number the 512 MB limit applies to.
function memMB() {
  const rss = (pid) => {
    try { return Number(/VmRSS:\s+(\d+)/.exec(fs.readFileSync(`/proc/${pid}/status`, 'utf8'))[1]) / 1024; } catch { return 0; }
  };
  const node = rss('self');
  const child = server ? rss(server.pid) : 0;
  return { nodeMB: Math.round(node), llamafileMB: Math.round(child), totalMB: Math.round(node + child) };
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

async function ensureServer() {
  if (server) return false;
  const a = Runtime.getAssets();
  const m = JSON.parse(fs.readFileSync(a['/manifest.json'].path, 'utf8'));
  const t0 = Date.now();
  await Promise.all([fetchFile(m.llamafile, '/tmp/llamafile'), fetchFile(m.model, '/tmp/model.gguf')]);
  fs.chmodSync('/tmp/llamafile', 0o755);
  // llamafile's APE shell bootstrap gunzips its Linux loader with `gzip`, which Twilio lacks. It skips
  // that step when $TMPDIR/.ape-1.10 already exists, so unpack the loader here with zlib instead.
  // Offset/length come from the bootstrap's Linux x86_64 branch for llamafile 0.10.6.
  const fd = fs.openSync('/tmp/llamafile', 'r');
  const gz = Buffer.alloc(m.apeLoader.count);
  fs.readSync(fd, gz, 0, gz.length, m.apeLoader.skip);
  fs.closeSync(fd);
  const loader = zlib.gunzipSync(gz);
  if (loader.readUInt32BE(0) !== 0x7f454c46) throw new Error('APE loader is not an ELF');
  fs.writeFileSync('/tmp/.ape-1.10', loader, { mode: 0o755 });
  const fetchMs = Date.now() - t0;

  const t1 = Date.now();
  const log = fs.openSync('/tmp/llamafile.log', 'w');
  const child = spawn('/bin/sh', ['/tmp/llamafile', '-m', '/tmp/model.gguf', '--server', '--host', '127.0.0.1', '--port', String(PORT),
    '--gpu', 'disable', '-ngl', '0', '-t', String(m.threads || 2), '-tb', String(m.threads || 2), '-c', '1024', '-b', '128', '-ub', '128',
    '-np', '1', '--no-warmup'], { env: { ...process.env, PATH: `${process.env.PATH || ''}:/usr/bin:/bin`, HOME: '/tmp', TMPDIR: '/tmp' }, stdio: ['ignore', log, log] });
  let spawnError = null;
  child.on('error', (e) => { spawnError = e; });
  child.on('exit', () => { if (server === child) server = null; });
  server = child;
  for (;;) {
    if (spawnError) { server = null; throw spawnError; }
    if (!server) throw new Error(`llamafile exited: ${fs.readFileSync('/tmp/llamafile.log', 'utf8').slice(-800)}`);
    try { if ((await fetch(`${BASE}/health`, { signal: AbortSignal.timeout(500) })).ok) break; } catch {}
    if (Date.now() - t1 > 8500) throw new Error(`llamafile not healthy after 8.5 s: ${fs.readFileSync('/tmp/llamafile.log', 'utf8').slice(-800)}`);
    await new Promise((r) => setTimeout(r, 100));
  }
  info = { model: m.name, fetchMs, startMs: Date.now() - t1, modelMB: +(fs.statSync('/tmp/model.gguf').size / 1e6).toFixed(1) };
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
