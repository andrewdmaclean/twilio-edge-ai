// Models in the twilio-llm Service, one at a time (see lib/models.cjs). Usage (or: bash services/llm/model.sh ...):
//   node services/llm/model.cjs list            what is deployed, what can be added
//   node services/llm/model.cjs add <id>        download it (pinned, checksum-checked), upload its pieces, redeploy
//   node services/llm/model.cjs remove <id>     redeploy without it (Granite, the default, stays)
//   node services/llm/model.cjs fetch <id>      only download it to hf/models/ (for running locally)
// setup.sh also uses `snapshot` and `reattach` so a standard deploy keeps the models added here.
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const { MODELS, DEFAULT_MODEL, PIECE_BYTES, piecePaths } = require('./lib/models.cjs');
const ROOT = path.resolve(__dirname, '../..'), LOCAL = path.join(ROOT, 'hf/models');

// ---- Local copies ---------------------------------------------------------------------------------------------
const localPath = id => path.join(LOCAL, MODELS[id].file);
async function sha256(file) {
  const h = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) h.update(chunk);
  return h.digest('hex');
}
// Download a model into hf/models/ unless it is already there; the checksum must match the pinned one.
async function fetchModel(id) {
  const m = MODELS[id], dest = localPath(id);
  if (fs.existsSync(dest) && fs.statSync(dest).size === m.bytes) return dest;
  fs.mkdirSync(LOCAL, { recursive: true });
  const legacy = path.join(ROOT, 'hf/shortlist', m.file); // the first Granite download lives here
  if (fs.existsSync(legacy) && fs.statSync(legacy).size === m.bytes && await sha256(legacy) === m.sha256) { fs.linkSync(legacy, dest); return dest; }
  const url = `https://huggingface.co/${m.repo}/resolve/${m.revision}/${m.file}`, tmp = dest + '.tmp';
  console.log(`Downloading ${m.name} (${Math.round(m.bytes / 1e6)} MB) from ${m.repo}…`);
  const r = await fetch(url);
  if (!r.ok) throw new Error(`Download failed: ${r.status} ${url}`);
  const out = fs.createWriteStream(tmp), h = crypto.createHash('sha256');
  for await (const chunk of r.body) { h.update(chunk); if (!out.write(chunk)) await new Promise(ok => out.once('drain', ok)); }
  await new Promise((ok, no) => out.end(e => (e ? no(e) : ok())));
  if (h.digest('hex') !== m.sha256 || fs.statSync(tmp).size !== m.bytes) { fs.rmSync(tmp); throw new Error(`${m.file}: checksum does not match the pinned file.`); }
  fs.renameSync(tmp, dest);
  return dest;
}

// ---- Twilio Serverless API --------------------------------------------------------------------------------------
// The same calls `twilio serverless:deploy` makes (@twilio-labs/serverless-api), used directly so one model can be
// added to what is deployed: upload its pieces as new asset versions, then build from the deployed build's versions
// plus those, and deploy that build.
const SERVICE = 'twilio-llm', S = 'https://serverless.twilio.com/v1', U = 'https://serverless-upload.twilio.com/v1';
function twilioApi({ accountSid, authToken, fetchImpl = fetch }) {
  const auth = 'Basic ' + Buffer.from(`${accountSid}:${authToken}`).toString('base64');
  async function call(method, url, body) {
    const form = body instanceof URLSearchParams;
    const r = await fetchImpl(url, { method, body: form ? body.toString() : body, headers: { Authorization: auth, ...(form ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}) } });
    const json = r.status === 204 ? null : await r.json().catch(() => null);
    if (!r.ok) throw new Error(`Twilio ${method} ${url.replace(/^https:\/\/[^/]+/, '')}: ${r.status} ${json?.message || ''}`);
    return json;
  }
  async function list(url, key) {
    const out = [];
    for (let next = `${url}?PageSize=100`; next; ) { const page = await call('GET', next); out.push(...page[key]); next = page.meta?.next_page_url; }
    return out;
  }
  return { call, list };
}
// The Service, its production environment and the build that environment runs.
async function deployed(api) {
  const service = (await api.list(`${S}/Services`, 'services')).find(s => s.unique_name === SERVICE);
  if (!service) return null;
  const environments = await api.list(`${S}/Services/${service.sid}/Environments`, 'environments');
  const env = environments.find(e => e.unique_name === 'production') || environments[0];
  const build = env?.build_sid ? await api.call('GET', `${S}/Services/${service.sid}/Builds/${env.build_sid}`) : null;
  return { service, env, build };
}
// The manifest the Functions read (a private asset): the llama.cpp files and each model's pieces, from the paths in a build.
function manifestFor(paths) {
  const models = {};
  for (const p of [...paths].sort()) { const m = /^\/models\/([^/]+)\/\d+\.bin$/.exec(p); if (m) (models[m[1]] ??= []).push(p); }
  return { bundle: paths.filter(p => /^\/llama-.+\.gz\.bin$/.test(p)).map(p => p.slice(1)).sort(), models, adapters: [] };
}
const modelOf = path => /^\/models\/([^/]+)\//.exec(path)?.[1] ?? null;
async function uploadVersion(api, serviceSid, assetSid, path, visibility, bytes, type) {
  const form = new FormData();
  form.append('Path', path); form.append('Visibility', visibility);
  form.append('Content', new Blob([bytes], { type }), path.split('/').pop());
  return api.call('POST', `${U}/Services/${serviceSid}/Assets/${assetSid}/Versions`, form);
}
// Build from these asset versions (functions and dependencies as deployed), wait for it, and make it live.
async function rebuild(api, { service, env, build }, assetVersions, newPaths, { log = console.log, pollMs = 3000 } = {}) {
  const manifestAsset = build.asset_versions.find(v => v.path === '/manifest.json')?.asset_sid;
  if (!manifestAsset) throw new Error('The deployed build has no /manifest.json (deploy with setup.sh first).');
  const keep = assetVersions.filter(v => v.path !== '/manifest.json');
  const manifest = manifestFor(keep.map(v => v.path));
  const mv = await uploadVersion(api, service.sid, manifestAsset, '/manifest.json', 'private', JSON.stringify(manifest), 'application/json');
  const form = new URLSearchParams();
  for (const v of build.function_versions) form.append('FunctionVersions', v.sid);
  for (const v of [...keep, mv]) form.append('AssetVersions', v.sid);
  if (build.dependencies?.length) form.append('Dependencies', `"${JSON.stringify(build.dependencies)}"`); // as serverless-api sends it
  if (build.runtime) form.append('Runtime', build.runtime);
  const b = await api.call('POST', `${S}/Services/${service.sid}/Builds`, form);
  log(`Building (${newPaths})…`);
  for (let status = b.status; status !== 'completed'; ) {
    if (status === 'failed') throw new Error(`Build ${b.sid} failed.`);
    await new Promise(r => setTimeout(r, pollMs));
    status = (await api.call('GET', `${S}/Services/${service.sid}/Builds/${b.sid}/Status`)).status;
  }
  await api.call('POST', `${S}/Services/${service.sid}/Environments/${env.sid}/Deployments`, new URLSearchParams({ BuildSid: b.sid }));
  return { build: b.sid, models: Object.keys(manifest.models) };
}
// Add one model: upload its pieces (4 at a time), then redeploy with everything already deployed plus those.
async function addModel(api, id, { file, log = console.log, pollMs } = {}) {
  const cur = await deployed(api);
  if (!cur?.build) throw new Error('No deployed twilio-llm Service yet: run services/llm/setup.sh first.');
  if (cur.build.asset_versions.some(v => modelOf(v.path) === id)) { log(`${MODELS[id].name} is already in the Service.`); return null; }
  const assets = new Map((await api.list(`${S}/Services/${cur.service.sid}/Assets`, 'assets')).map(a => [a.friendly_name, a.sid]));
  const paths = piecePaths(id), fd = fs.openSync(file, 'r'), uploaded = [];
  let next = 0, done = 0;
  async function worker() {
    for (let i; (i = next++) < paths.length; ) {
      const p = paths[i], bytes = Buffer.alloc(Math.min(PIECE_BYTES, MODELS[id].bytes - i * PIECE_BYTES));
      fs.readSync(fd, bytes, 0, bytes.length, i * PIECE_BYTES);
      const name = p.slice(1), assetSid = assets.get(name) ?? (await api.call('POST', `${S}/Services/${cur.service.sid}/Assets`, new URLSearchParams({ FriendlyName: name }))).sid;
      uploaded[i] = await uploadVersion(api, cur.service.sid, assetSid, p, 'protected', bytes, 'application/octet-stream');
      log(`  uploaded ${++done}/${paths.length}`);
    }
  }
  log(`Uploading ${MODELS[id].name}: ${paths.length} pieces of 20 MB…`);
  try { await Promise.all([worker(), worker(), worker(), worker()]); } finally { fs.closeSync(fd); }
  return rebuild(api, cur, [...cur.build.asset_versions, ...uploaded], `+ ${id}`, { log, pollMs });
}
async function removeModel(api, id, { log = console.log, pollMs } = {}) {
  if (id === DEFAULT_MODEL) throw new Error(`${MODELS[id].name} is the default and ships with every deploy.`);
  const cur = await deployed(api);
  if (!cur?.build?.asset_versions.some(v => modelOf(v.path) === id)) { log(`${id} is not in the Service.`); return null; }
  return rebuild(api, cur, cur.build.asset_versions.filter(v => modelOf(v.path) !== id), `- ${id}`, { log, pollMs });
}
// Around a standard deploy (setup.sh): note the models added with this command, then put their already-uploaded
// pieces back into the new build (a standard deploy only contains Granite).
async function snapshot(api) {
  const cur = await deployed(api);
  return (cur?.build?.asset_versions || []).filter(v => modelOf(v.path) && modelOf(v.path) !== DEFAULT_MODEL).map(v => ({ path: v.path, sid: v.sid }));
}
async function reattach(api, saved, { log = console.log, pollMs } = {}) {
  const cur = await deployed(api), have = new Set(cur.build.asset_versions.map(v => v.path));
  const back = saved.filter(v => !have.has(v.path));
  if (!back.length) return null;
  return rebuild(api, cur, [...cur.build.asset_versions, ...back], `+ ${[...new Set(back.map(v => modelOf(v.path)))].join(', ')} again`, { log, pollMs });
}

module.exports = { fetchModel, localPath, sha256, twilioApi, deployed, manifestFor, addModel, removeModel, snapshot, reattach };
if (require.main === module) {
  const [cmd, arg] = process.argv.slice(2);
  const known = () => { if (!MODELS[arg]) { console.error(`Unknown model "${arg}". Models: ${Object.keys(MODELS).join(', ')}`); process.exit(1); } };
  const api = () => {
    const { TWILIO_ACCOUNT_SID: accountSid, TWILIO_AUTH_TOKEN: authToken } = process.env;
    if (!accountSid || !authToken) { console.error('Set TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN (the repo .env; model.sh loads it).'); process.exit(1); }
    return twilioApi({ accountSid, authToken });
  };
  (async () => {
    if (cmd === 'fetch') { known(); console.log(await fetchModel(arg)); }
    else if (cmd === 'add') {
      known(); const r = await addModel(api(), arg, { file: await fetchModel(arg) });
      if (r) console.log(`Done. ${MODELS[arg].name} is in the Service: pick it in the playground's Model menu and Save.`);
    } else if (cmd === 'remove') { known(); const r = await removeModel(api(), arg); if (r) console.log(`Done. Models now: ${r.models.join(', ')}`); }
    else if (cmd === 'list') {
      const cur = await deployed(api()), have = new Set((cur?.build?.asset_versions || []).map(v => modelOf(v.path)).filter(Boolean));
      for (const [id, m] of Object.entries(MODELS))
        console.log(`${have.has(id) ? '✓ in Service' : '  not added '}  ${id.padEnd(20)} ${m.name.padEnd(18)} ${String(Math.round(m.bytes / 1e6)).padStart(4)} MB`);
      if (!cur) console.log('(no twilio-llm Service deployed yet)');
    } else if (cmd === 'snapshot') console.log(JSON.stringify(await snapshot(api())));
    else if (cmd === 'reattach') { const r = await reattach(api(), JSON.parse(fs.readFileSync(arg, 'utf8'))); if (r) console.log(`Kept the added models: ${r.models.join(', ')}`); }
    else { console.error('Usage: model.sh list | add <id> | remove <id>    (node model.cjs fetch <id> downloads one for local use)'); process.exit(1); }
  })().catch(e => { console.error(e.message); process.exit(1); });
}
