const fs = require('fs');
const { spawn } = require('child_process');
const { pipeline } = require('stream/promises');
const { Readable } = require('stream');
const { createHash } = require('crypto');
let needleChild = null;
let busy = false;
const read = path => { try { return fs.readFileSync(path, 'utf8').trim(); } catch { return null; } };
function cgroup() {
  const current = read('/sys/fs/cgroup/memory.current') || read('/sys/fs/cgroup/memory/memory.usage_in_bytes');
  const peak = read('/sys/fs/cgroup/memory.peak') || read('/sys/fs/cgroup/memory/memory.max_usage_in_bytes');
  const limit = read('/sys/fs/cgroup/memory.max') || read('/sys/fs/cgroup/memory/memory.limit_in_bytes');
  const mib = value => value && /^\d+$/.test(value) ? +(Number(value) / 1048576).toFixed(1) : null;
  return { currentMiB: mib(current), peakMiB: mib(peak), limitMiB: mib(limit) };
}
function reply(body, status = 200) {
  const response = new Twilio.Response();
  response.setStatusCode(status); response.appendHeader('Content-Type', 'application/json');
  response.setBody(body); return response;
}
function helper(name) {
  const functions = Runtime.getFunctions();
  return (functions[name] || functions['/' + name]).path;
}
async function prepareNeedle(manifest) {
  const assets = Runtime.getAssets();
  const dest = '/tmp/needle3.cact';
  const expected = manifest.needle.parts.reduce((sum, p) => sum + p.bytes, 0);
  if (!fs.existsSync(dest) || fs.statSync(dest).size !== expected) {
    const partial = dest + '.tmp';
    fs.writeFileSync(partial, '');
    const signal = AbortSignal.timeout(6000);
    for (const part of manifest.needle.parts) {
      if (part.asset) {
        await pipeline(fs.createReadStream(assets[part.asset].path), fs.createWriteStream(partial, { flags: 'a' }));
      } else {
        const response = await fetch(part.url, { signal });
        if (!response.ok) throw new Error(`Needle model HTTP ${response.status}`);
        await pipeline(Readable.fromWeb(response.body), fs.createWriteStream(partial, { flags: 'a' }), { signal });
      }
    }
    const hash = createHash('sha256');
    for await (const chunk of fs.createReadStream(partial)) hash.update(chunk);
    if (hash.digest('hex') !== manifest.needle.sha256 || fs.statSync(partial).size !== expected) throw new Error('Needle model integrity failure');
    fs.renameSync(partial, dest);
  }
  return { modelPath: dest, libraryPath: assets[manifest.needle.library].path };
}
async function runNeedle(paths, game, command, timeoutMs) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [helper('needle-worker'), helper('needle-binding'), helper('game-tools'),
      paths.libraryPath, paths.modelPath, game, command], {
      env: { ...process.env, NEEDLE_TELEMETRY: '0', DO_NOT_TRACK: '1', HF_HUB_OFFLINE: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    needleChild = child;
    let stdout = '', stderr = '', timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL'); }, timeoutMs);
    child.stdout.on('data', data => { stdout += data; });
    child.stderr.on('data', data => { stderr = (stderr + data).slice(-1000); });
    child.once('error', error => { clearTimeout(timer); needleChild = null; reject(error); });
    child.once('close', (code, signal) => {
      clearTimeout(timer); needleChild = null;
      if (timedOut || code !== 0) return reject(new Error(`Needle worker ${timedOut ? 'timed out' : `exit ${code}/${signal}`}: ${stderr}`));
      try { resolve(JSON.parse(stdout.trim().split('\n').at(-1))); } catch { reject(new Error('Invalid Needle worker response')); }
    });
  });
}
exports.handler = async (context, event) => {
  if (!context.PROBE_KEY || event.key !== context.PROBE_KEY) return reply({ error: 'forbidden' }, 403);
  if (busy) return reply({ error: 'busy' }, 429);
  busy = true;
  const started = Date.now();
  const native = require(helper('native'));
  const phase = event.phase || 'combined';
  const timeline = [];
  let peakObservedMiB = 0;
  function sample(label) {
    const memory = native.memory();
    const status = needleChild ? read(`/proc/${needleChild.pid}/status`) : null;
    const needleMiB = status ? Number(/VmRSS:\s+(\d+)/.exec(status)?.[1] || 0) / 1024 : 0;
    const totalMiB = memory.totalMB + needleMiB;
    peakObservedMiB = Math.max(peakObservedMiB, totalMiB);
    const entry = { label, ms: Date.now() - started, nodeMiB: memory.nodeMB, lfmMiB: memory.serverMB,
      needleMiB: +needleMiB.toFixed(1), totalMiB: +totalMiB.toFixed(1), cgroup: cgroup() };
    if (label) timeline.push(entry);
    return entry;
  }
  const timer = setInterval(() => sample(null), 100);
  try {
    await native.stop();
    sample('beforePrepare');
    const manifest = JSON.parse(fs.readFileSync(Runtime.getAssets()['/manifest.json'].path, 'utf8'));
    const paths = await prepareNeedle(manifest);
    if (Date.now() - started > 1000) return reply({ phase, status: 'loading', stage: 'needle-assets-ready', totalMs: Date.now() - started, memory: sample('needleAssetsReady') });
    const prepared = await native.prepare();
    if (prepared === 'loading') return reply({ phase, status: 'loading', ...native.info(), totalMs: Date.now() - started, memory: sample('loading') });
    sample('prepared');
    if (phase === 'prepare') return reply({ phase, status: 'ready', totalMs: Date.now() - started, memory: sample('ready') });
    const game = event.game === 'machine' ? 'machine' : 'tanks';
    const command = String(event.command || (game === 'machine' ? 'put the ramp under the bucket' : 'fire at angle 45 power 70')).slice(0, 300);
    const needleStart = Date.now();
    const needle = await runNeedle(paths, game, command, 6500);
    const needleMs = Date.now() - needleStart;
    sample('needleExited');
    const tools = require(helper('game-tools')).tools(game);
    const call = needle.result.function_calls?.[0];
    const definition = tools.find(tool => tool.name === call?.name);
    const grounded = !needle.result.validation?.ungrounded?.length;
    if (!definition || !grounded || !needle.result.success) return reply({ phase, error: 'Needle did not return a grounded game call', needle, timeline, totalMs: Date.now() - started });
    if (phase === 'needle') return reply({ phase, call, needle, needleMs, timeline, peakObservedMiB, totalMs: Date.now() - started });
    const start = Date.now();
    await native.start();
    const lfmStartMs = Date.now() - start;
    sample('lfmStarted');
    const prompt = game === 'machine' ? `Player action: ${JSON.stringify(call)}. React in one short sentence.`
      : `Player action: ${JSON.stringify(call)}. Your last shot fell short. React briefly.`;
    const generation = await native.generate({ system: game === 'machine' ? 'You are a playful physics puzzle designer. Be brief.' : 'You are Pip, a playful tank. One short sentence.',
      prompt, tokens: 12, timeoutMs: Math.max(100, 8500 - (Date.now() - started)) });
    sample('lfmGenerated');
    await native.stop();
    sample('lfmExited');
    return reply({ phase, sameInvocation: true, call, needle, needleMs, lfmStartMs, generation, timeline,
      peakObservedMiB: +peakObservedMiB.toFixed(1), totalMs: Date.now() - started });
  } catch (error) {
    await native.stop();
    return reply({ phase, error: String(error.stack).slice(0, 1400), timeline,
      peakObservedMiB: +peakObservedMiB.toFixed(1), totalMs: Date.now() - started }, 500);
  } finally {
    clearInterval(timer); busy = false;
  }
};
