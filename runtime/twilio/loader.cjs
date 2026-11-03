// Runs as a short-lived child process so download buffers never stay in the Function's own memory.
// Writes go to a temporary name and are renamed, which is safe even while llama-server is running.
// argv: part (0|1|join). Env: DOMAIN_NAME, AUTH_TOKEN, MANIFEST (path), MODEL (which of the manifest's models).
const fs = require('fs'), crypto = require('crypto'), zlib = require('zlib');
const { pipeline } = require('stream/promises');
const { Readable } = require('stream');
const m = JSON.parse(fs.readFileSync(process.env.MANIFEST, 'utf8'));
// LoRA adapters listed in the deploy manifest (none for the base model).
const ADAPTERS = m.adapters || [];
// The model's pieces: { models: { id: ['/models/id/00.bin', ...] } }, or the older single-model { model: ['model-00.bin', ...] }.
const PIECES = m.models ? m.models[process.env.MODEL] : (m.model || []).map(c => '/' + c);
if (!PIECES || !PIECES.length) throw new Error(`model ${process.env.MODEL} is not in the manifest`);
async function asset(path) {
  const url = `https://${process.env.DOMAIN_NAME}${path}`;
  const r = await fetch(url, { headers: { 'X-Twilio-Signature': crypto.createHmac('sha1', process.env.AUTH_TOKEN).update(url).digest('base64') } });
  if (!r.ok) throw new Error(`${r.status} ${path}`);
  return Readable.fromWeb(r.body);
}
async function save(path, dest, gunzip) {
  const tmp = dest + '.tmp';
  await (gunzip ? pipeline(await asset(path), zlib.createGunzip(), fs.createWriteStream(tmp)) : pipeline(await asset(path), fs.createWriteStream(tmp)));
  fs.renameSync(tmp, dest);
}
// Model chunks of one half are fetched in parallel, then appended in order into /tmp/model.partN.
async function half(n) {
  const h = Math.ceil(PIECES.length / 2), names = n === 0 ? PIECES.slice(0, h) : PIECES.slice(h);
  const local = p => '/tmp/chunks/' + p.replace(/\//g, '_');
  fs.mkdirSync('/tmp/chunks', { recursive: true });
  await Promise.all(names.map((p) => save(p, local(p))));
  const tmp = `/tmp/model.part${n}.tmp`;
  fs.rmSync(tmp, { force: true });
  for (const p of names) { await pipeline(fs.createReadStream(local(p)), fs.createWriteStream(tmp, { flags: 'a' })); fs.rmSync(local(p)); }
  fs.renameSync(tmp, `/tmp/model.part${n}`);
}
async function main() {
  const part = process.argv[2];
  fs.mkdirSync('/tmp/llama', { recursive: true });
  if (part === '0') await half(0);
  else if (part === '1') {
    await Promise.all([half(1),
      ...m.bundle.map((b) => save('/' + b, '/tmp/llama/' + b.replace(/^llama-/, '').replace(/\.gz\.bin$/, ''), true)),
      ...ADAPTERS.map((a) => save(`/${a}.bin`, `/tmp/${a}.gguf`))]);
    fs.chmodSync('/tmp/llama/llama-server', 0o755);
  } else if (part === 'join') {
    if (!fs.existsSync('/tmp/model.gguf')) {
      // Rename the first half and append the second, so the model is never on disk twice (/tmp is ~538 MB).
      fs.renameSync('/tmp/model.part0', '/tmp/model.gguf.tmp');
      await pipeline(fs.createReadStream('/tmp/model.part1'), fs.createWriteStream('/tmp/model.gguf.tmp', { flags: 'a' }));
      fs.rmSync('/tmp/model.part1');
      fs.renameSync('/tmp/model.gguf.tmp', '/tmp/model.gguf');
    }
  }
}
main().then(() => process.exit(0), (e) => { console.error(String(e.stack || e)); process.exit(1); });
