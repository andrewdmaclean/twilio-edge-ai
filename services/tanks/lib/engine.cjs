// llama-server inside the Function: base Granite + the command and TWILL adapters, picked per request.
// Steps, one Function call each (all under 10 s): load 0, load 1, start, warm commands, warm TWILL (x2).
// State lives in this container's /tmp and process; a new container starts from step 1.
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const PORT = 8092, BASE = `http://127.0.0.1:${PORT}`;
let server = null, warmed = new Set();
const STEPS = ['load0', 'load1', 'start', 'warm:command', 'warm:twill:120', 'warm:twill:240'];
// Adapter 0 = commands (slot 0), adapter 1 = TWILL (slot 1).
const extraFor = job => ({ lora: [{ id: 0, scale: job === 'command' ? 1 : 0 }, { id: 1, scale: job === 'twill' ? 1 : 0 }], id_slot: job === 'command' ? 0 : 1 });
function memory() { try { const s = fs.readFileSync('/proc/meminfo', 'utf8'); return Math.round(Number(/MemAvailable:\s+(\d+)/.exec(s)[1]) / 1024); } catch { return null; } }
function loader(env, part) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--max-old-space-size=64', env.loaderPath, part], { env: { PATH: process.env.PATH, DOMAIN_NAME: env.domain, AUTH_TOKEN: env.authToken, MANIFEST: env.manifestPath }, stdio: ['ignore', 'ignore', 'pipe'] });
    let err = ''; child.stderr.on('data', d => { err += d; });
    child.on('error', reject);
    child.on('exit', code => code === 0 ? resolve() : reject(new Error(`loader ${part} failed: ${err.slice(-300)}`)));
  });
}
const done = () => STEPS.filter(s => s === 'load0' ? fs.existsSync('/tmp/model.part0') || fs.existsSync('/tmp/model.gguf')
  : s === 'load1' ? fs.existsSync('/tmp/llama/llama-server') && fs.existsSync('/tmp/twill.gguf')
  : s === 'start' ? Boolean(server) : warmed.has(s));
function status() { const d = done(); return { ready: d.length === STEPS.length, next: STEPS.find(s => !d.includes(s)) ?? null, done: d.length, steps: STEPS.length, freeMB: memory() }; }
async function start(env) {
  if (server) return;
  await loader(env, 'join');
  const args = ['-m', '/tmp/model.gguf', '--host', '127.0.0.1', '--port', String(PORT), '-ngl', '0', '-t', '1', '-tb', '1', '-np', '2', '-c', '768',
    '-b', '64', '-ub', '64', '--no-warmup', '--lora', '/tmp/commands.gguf,/tmp/twill.gguf', '--lora-init-without-apply'];
  const log = fs.openSync('/tmp/llama-server.log', 'w');
  const child = spawn('/tmp/llama/llama-server', args, { env: { PATH: process.env.PATH, LD_LIBRARY_PATH: '/tmp/llama', HOME: '/tmp', TMPDIR: '/tmp' }, stdio: ['ignore', log, log] });
  child.on('exit', () => { if (server === child) { server = null; warmed = new Set(); } });
  server = child;
  const t = Date.now();
  for (;;) {
    if (!server) throw new Error('llama-server exited: ' + fs.readFileSync('/tmp/llama-server.log', 'utf8').slice(-300));
    try { if ((await fetch(`${BASE}/health`, { signal: AbortSignal.timeout(500) })).ok) return; } catch {}
    if (Date.now() - t > 8000) throw new Error('llama-server did not become healthy in 8 s');
    await new Promise(r => setTimeout(r, 100));
  }
}
// Cache the first `tokens` tokens of a prompt in a job's slot, so later turns only process what changed.
async function warmPrompt(job, messages, tools, tokens) {
  const post = async (route, body) => (await fetch(BASE + route, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(9000) })).json();
  const { prompt } = await post('/apply-template', { messages, ...(tools ? { tools } : {}) });
  const ids = (await post('/tokenize', { content: prompt, add_special: false, parse_special: true })).tokens;
  await post('/completion', { prompt: ids.slice(0, tokens), n_predict: 0, cache_prompt: true, ...extraFor(job) });
}
// Run the next unfinished step. `prompts` supplies the current command and TWILL prompts for warming.
async function step(env, prompts) {
  const next = status().next;
  if (next === 'load0') await loader(env, '0');
  else if (next === 'load1') await loader(env, '1');
  else if (next === 'start') await start(env);
  else if (next === 'warm:command') { const p = prompts.command(); await warmPrompt('command', p.messages, p.tools, 400); warmed.add(next); }
  else if (next?.startsWith('warm:twill')) { const p = prompts.twill(); await warmPrompt('twill', p.messages, null, Number(next.split(':')[2])); warmed.add(next); }
  return { step: next, ...status() };
}
module.exports = { BASE, extraFor, status, step };
