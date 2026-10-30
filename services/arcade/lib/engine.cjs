// llama-server inside the Function: base Granite + the command adapter, with one prompt-cache slot per game.
// Steps, one Function call each (all under 10 s): load 0, load 1, start, then cache each game's prompt prefix.
// State lives in this container's /tmp and process; a new container starts from step 1.
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const PORT = 8092, BASE = `http://127.0.0.1:${PORT}`;
let server = null, warmed = new Set();
// Prompts are cached in chunks of <= 150 tokens: Twilio processes ~30 prompt tokens/s, so each call stays near 5 s.
const STEPS = ['load0', 'load1', 'start', 'warm:tanks:150', 'warm:machine:150', 'warm:machine:300'];
const SLOT = { tanks: 0, machine: 1 };
const extraFor = game => ({ lora: [{ id: 0, scale: 1 }], id_slot: SLOT[game] });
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
  : s === 'load1' ? fs.existsSync('/tmp/llama/llama-server') && fs.existsSync('/tmp/commands.gguf')
  : s === 'start' ? Boolean(server) : warmed.has(s));
function status() { const d = done(); return { ready: d.length === STEPS.length, next: STEPS.find(s => !d.includes(s)) ?? null, done: d.length, steps: STEPS.length, freeMB: memory() }; }
async function start(env) {
  if (server) return;
  await loader(env, 'join');
  const args = ['-m', '/tmp/model.gguf', '--host', '127.0.0.1', '--port', String(PORT), '-ngl', '0', '-t', '1', '-tb', '1', '-np', '2', '-c', '768',
    '-b', '64', '-ub', '64', '--no-warmup', '--lora', '/tmp/commands.gguf', '--lora-init-without-apply'];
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
async function warmPrompt(game, messages, tools, tokens) {
  const post = async (route, body) => (await fetch(BASE + route, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(9000) })).json();
  const { prompt } = await post('/apply-template', { messages, ...(tools ? { tools } : {}) });
  const ids = (await post('/tokenize', { content: prompt, add_special: false, parse_special: true })).tokens;
  await post('/completion', { prompt: ids.slice(0, tokens), n_predict: 0, cache_prompt: true, ...extraFor(game) });
}
// Run the next unfinished step. `prompts.command(game)` supplies each game's current command prompt for warming.
async function step(env, prompts) {
  const next = status().next;
  if (next === 'load0') await loader(env, '0');
  else if (next === 'load1') await loader(env, '1');
  else if (next === 'start') await start(env);
  else if (next?.startsWith('warm:')) {
    const [, game, tokens] = next.split(':'), p = prompts.command(game);
    await warmPrompt(game, p.messages, p.tools, Number(tokens));
    warmed.add(next);
  }
  return { step: next, ...status() };
}
module.exports = { BASE, extraFor, status, step };
