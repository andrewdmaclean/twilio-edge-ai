// llama-server inside the Function: base Granite + the command, TWILL and designer adapters, picked per request.
// Steps, one Function call each (all under 10 s): load 0, load 1, start, then cache each job's prompt prefix.
// State lives in this container's /tmp and process; a new container starts from step 1.
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const PORT = 8092, BASE = `http://127.0.0.1:${PORT}`;
let server = null, warmed = new Set();
// Prompts are cached in chunks of <= 150 tokens: Twilio processes ~30 prompt tokens/s, so each call stays near 5 s.
const STEPS = ['load0', 'load1', 'start', 'warm:command:tanks:150', 'warm:command:machine:150', 'warm:command:machine:300',
  'warm:twill:-:120', 'warm:twill:-:240', 'warm:designer:-:120', 'warm:designer:-:240'];
// Adapters: 0 commands, 1 TWILL, 2 designer. Each job keeps its own prompt-cache slot.
const ADAPTER = { command: 0, twill: 1, designer: 2 }, SLOT = { 'command:tanks': 0, 'command:machine': 1, twill: 2, designer: 3 };
const extraFor = (job, game) => ({ lora: [0, 1, 2].map(id => ({ id, scale: id === ADAPTER[job] ? 1 : 0 })), id_slot: SLOT[job === 'command' ? `command:${game}` : job] });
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
  : s === 'load1' ? fs.existsSync('/tmp/llama/llama-server') && fs.existsSync('/tmp/designer.gguf')
  : s === 'start' ? Boolean(server) : warmed.has(s));
function status() { const d = done(); return { ready: d.length === STEPS.length, next: STEPS.find(s => !d.includes(s)) ?? null, done: d.length, steps: STEPS.length, freeMB: memory() }; }
async function start(env) {
  if (server) return;
  await loader(env, 'join');
  const args = ['-m', '/tmp/model.gguf', '--host', '127.0.0.1', '--port', String(PORT), '-ngl', '0', '-t', '1', '-tb', '1', '-np', '4', '-c', '1536',
    '-b', '64', '-ub', '64', '--no-warmup', '--lora', '/tmp/commands.gguf,/tmp/twill.gguf,/tmp/designer.gguf', '--lora-init-without-apply'];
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
async function warmPrompt(job, game, messages, tools, tokens) {
  const post = async (route, body) => (await fetch(BASE + route, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(9000) })).json();
  const { prompt } = await post('/apply-template', { messages, ...(tools ? { tools } : {}) });
  const ids = (await post('/tokenize', { content: prompt, add_special: false, parse_special: true })).tokens;
  await post('/completion', { prompt: ids.slice(0, tokens), n_predict: 0, cache_prompt: true, ...extraFor(job, game) });
}
// Run the next unfinished step. `prompts` supplies current prompts (command(game), twill(), designer()) for warming.
async function step(env, prompts) {
  const next = status().next;
  if (next === 'load0') await loader(env, '0');
  else if (next === 'load1') await loader(env, '1');
  else if (next === 'start') await start(env);
  else if (next?.startsWith('warm:')) {
    const [, job, game, tokens] = next.split(':'), p = job === 'command' ? prompts.command(game) : prompts[job]();
    await warmPrompt(job, game === '-' ? null : game, p.messages, p.tools, Number(tokens));
    warmed.add(next);
  }
  return { step: next, ...status() };
}
module.exports = { BASE, extraFor, status, step };
