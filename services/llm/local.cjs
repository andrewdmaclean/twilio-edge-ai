// Local Twilio Edge AI: the playground and the API on http://localhost:3002 with the same app code as the Functions,
// a local llama-server (Metal) and an in-memory stand-in for Sync (the inspector gets turns over server-sent events).
// Usage: npm run llm:local   (playground key and API token: "local"; scripts/fetch-llama-macos.sh gets llama-server).
// Models: whichever of lib/models.cjs are in hf/models/ (node services/llm/model.cjs fetch <id>).
const http = require('node:http'), fs = require('node:fs'), path = require('node:path'), { spawn } = require('node:child_process');
const { createApp, sameSecret } = require('./lib/app.cjs');
const { PRESETS, LIMITS } = require('./lib/llm.cjs');
const { MODELS } = require('./lib/models.cjs');
const { localPath } = require('./model.cjs');
const root = path.resolve(__dirname, '../..'), runtime = process.argv[2] || path.join(root, 'hf/llama-macos/llama-server');
const available = () => Object.keys(MODELS).filter(id => fs.existsSync(localPath(id)));
if (!fs.existsSync(runtime)) { console.error(`Missing ${runtime} (scripts/fetch-llama-macos.sh)`); process.exit(1); }
if (!available().length) { console.error('No models in hf/models/ (node services/llm/model.cjs fetch granite-4.0-350m)'); process.exit(1); }
const PORT = Number(process.env.PORT || 3002), LLAMA = Number(process.env.LLAMA_PORT || 8098), KEY = 'local'; // PORT and LLAMA_PORT let a second copy run

// In-memory Sync: documents, and a turns list that pushes new items to the playground.
const docs = new Map(), turns = [], listeners = new Set();
const sync = {
  async getDoc(name) { return docs.get(name) ?? null; },
  async setDoc(name, data) { const revision = String(Date.now()); docs.set(name, { data: structuredClone(data), revision }); return revision; },
  async addItem(list, data) { const item = { index: turns.length, data }; turns.push(item); turns.splice(0, Math.max(0, turns.length - 200)); for (const l of listeners) l(item); return item.index; },
};
// The local model: one llama-server on the GPU with the live setup's model; switching models restarts it (a second).
let llama = null, running = null, wanted = null;
const ok = () => Boolean(llama) && running === wanted?.id;
async function start(m) {
  if (llama) { const old = llama; llama = null; old.kill(); await new Promise(r => old.once('exit', r)); }
  running = null;
  const child = spawn(runtime, ['-m', localPath(m.id), '--port', String(LLAMA), '-ngl', '99', '-c', '4096', '-np', '2', '--no-warmup', ...m.args], { stdio: 'ignore' });
  llama = child;
  for (let i = 0; i < 300; i++) {
    try { if ((await fetch(server.BASE + '/health')).ok) { running = m.id; return; } } catch {}
    if (child.exitCode !== null) break;
    await new Promise(r => setTimeout(r, 200));
  }
  throw new Error(`llama-server did not start with ${m.id}`);
}
const server = { BASE: `http://127.0.0.1:${LLAMA}`, extraFor: slot => ({ id_slot: slot === 'api' ? 1 : 0 }), resetWarm() {}, use(m) { wanted = m; },
  status: () => ({ ready: ok(), next: ok() ? null : 'start', done: ok() ? 1 : 0, steps: 1, model: running, freeMB: null }),
  async step() { const was = ok(); if (!was) await start(wanted); return { step: was ? null : 'start', ...server.status() }; } };
const app = createApp({ server, sync, available, freshTokens: Infinity }); // a Mac reads prompts fast: no chunking

const assets = path.join(__dirname, 'assets'), TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const send = (res, status, body, headers = {}) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers }); res.end(JSON.stringify(body)); };
async function readJson(req) { let s = ''; for await (const c of req) { s += c; if (s.length > 64000) throw new Error('too large'); } return s ? JSON.parse(s) : {}; }
const httpServer = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost'), route = url.pathname;
  try {
    if (req.method === 'GET' && route === '/') { res.writeHead(302, { Location: '/playground.html' }); return res.end(); }
    if (req.method === 'GET' && route === '/playground-config.js') {
      res.writeHead(200, { 'Content-Type': 'text/javascript', 'Cache-Control': 'no-store' });
      return res.end(`window.PLAYGROUND = ${JSON.stringify({ local: true, eventsUrl: '/events' })};\n`);
    }
    // Locally the inspector uses server-sent events, so the Sync SDK is not needed.
    if (req.method === 'GET' && route === '/twilio-sync.min.js') { res.writeHead(200, { 'Content-Type': 'text/javascript' }); return res.end('// Sync SDK not used locally\n'); }
    if (req.method === 'GET' && /^\/(playground\.(html|js|css)|systemone\.html)$/.test(route)) {
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(route)] + '; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(fs.readFileSync(path.join(assets, route === '/systemone.html' ? 'playground.html' : route)));
    }
    if (req.method === 'GET' && route === '/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
      for (const item of turns.slice(-40)) res.write(`data: ${JSON.stringify(item.data)}\n\n`);
      const l = item => res.write(`data: ${JSON.stringify(item.data)}\n\n`); listeners.add(l); req.on('close', () => listeners.delete(l)); return;
    }
    if (req.method === 'GET' && route === '/warm') return send(res, 200, { ...app.status(), ready: await app.ready() });
    if (req.method === 'GET' && route === '/v1/models') return send(res, 200, app.models());
    if (req.method !== 'POST') return send(res, 404, { error: 'Not found' });
    const body = await readJson(req);
    if (route === '/v1/chat/completions') {
      if (!sameSecret(String(req.headers.authorization || '').replace(/^Bearer\s+/i, ''), KEY)) return send(res, 401, { error: { message: 'Missing or wrong API key.', type: 'invalid_api_key' } });
      const r = await app.chatCompletion(body, {}); return send(res, r.status, r.body, r.headers);
    }
    if (route === '/v1/systemone') {
      if (!sameSecret(String(req.headers.authorization || '').replace(/^Bearer\s+/i, ''), KEY)) return send(res, 401, { error: { message: 'Missing or wrong API key.', type: 'invalid_api_key' } });
      const r = await app.systemone(body, {}); return send(res, r.status, r.body, r.headers);
    }
    if (!sameSecret(body.key, KEY)) return send(res, 401, { error: 'Wrong or missing playground key.' });
    if (route === '/config') {
      try { const setup = body.action === 'save' ? await app.saveSetup(body.setup) : await app.getSetup();
        return send(res, 200, { setup, presets: PRESETS, limits: LIMITS, models: app.catalog(), apiBase: `http://localhost:${PORT}/v1`, phone: null }); }
      catch (e) { return send(res, 400, { error: e.message }); }
    }
    if (route === '/warm') return send(res, 200, await app.warmStep({}));
    if (route === '/playground-run') {
      const r = await app.runTurn({ source: 'playground', input: String(body.text || '').slice(0, 300), draft: body.setup || null });
      if (r.status === 'invalid') return send(res, 400, { error: r.error });
      return send(res, 200, r.status === 'warming' ? { ...(await app.warmStep({})), status: 'warming' } : r);
    }
    return send(res, 404, { error: 'Not found' });
  } catch (error) { console.error(error); return send(res, 500, { error: error.message }); }
});

process.on('exit', () => llama?.kill()); for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => process.exit(0));
httpServer.listen(PORT, '127.0.0.1', () => console.log(`Twilio Edge AI (local): http://localhost:${PORT}/playground.html#key=${KEY} · API token: ${KEY} · models: ${available().join(', ')}`));
module.exports = { app, sync, server };
