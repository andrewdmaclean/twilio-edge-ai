// Run 3: why was Laya English (Q4_0) slow on Twilio? Compares the same files with the default 4-bit repack, with
// --no-repack, and with --load-mode none (repacked, no memory-mapped file), for Laya English and for Granite. Per
// request: time, llama-server page faults read from disk (major), disk reads, and memory (own copies vs mapped file).
// Usage: node why.cjs https://<domain>/bench   (key from .deploy/bench/.env). Writes results-why.json.
const fs = require('node:fs'), path = require('node:path');
const url = process.argv[2], key = /^BENCH_KEY=(.+)$/m.exec(fs.readFileSync(path.join(__dirname, '../../.deploy/bench/.env'), 'utf8'))[1];
const median = xs => { const s = xs.filter(x => x != null).sort((a, b) => a - b); return s.length ? s[Math.floor((s.length - 1) / 2)] : null; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const log = [];
async function call(q) {
  const t = Date.now();
  try {
    const r = await fetch(`${url}?${new URLSearchParams({ key, ...q })}`, { signal: AbortSignal.timeout(20000) }), text = await r.text();
    let b; try { b = JSON.parse(text); } catch { b = { error: `not JSON (${r.status}): ${text.slice(0, 80)}` }; }
    const e = { q, http: r.status, wall: Date.now() - t, ...b }; log.push(e); return e;
  } catch (e) { const x = { q, error: e.message, wall: Date.now() - t }; log.push(x); return x; }
}
async function ready(model) {
  for (let i = 0; i < 40; i++) {
    const r = await call({ model, op: 'status' });
    if (r.status?.ready) return r;
    console.log(`  ${model} ${r.warming?.step ?? 'ERR ' + r.error}: ${r.ms ?? r.wall} ms, ${r.mem?.availableMB} MB free`);
    if (r.error) await sleep(4000);
  }
  throw new Error(`${model} never became ready`);
}
// One request per call; a timed-out request keeps the server busy, so wait before the next one.
async function measure(model, q, n) {
  const rows = [];
  for (let i = 0; i < n; i++) {
    const r = await call({ model, ...q });
    if (r.warming) { console.log(`  (another copy warming: ${r.warming.step})`); i--; continue; }
    if (r.error) { console.log(`  ${model} ${JSON.stringify(q)}: ERROR ${r.error}`); rows.push({ error: r.error }); await sleep(12000); continue; }
    rows.push({ ...r, freeMB: r.mem?.availableMB }); await sleep(800);
  }
  return rows;
}
async function main() {
  const out = {};
  for (const model of ['laya', 'laya_nr', 'laya_lm']) {
    console.log(`${model}: warming`); const r = await ready(model);
    out[model] = { atReady: r.proc, freeAtReady: r.mem?.availableMB };
    for (const len of ['short', 'medium', 'long']) out[model][len] = await measure(model, { op: 'probe', len }, 3);
  }
  for (const model of ['granite', 'granite_nr', 'granite_lm']) {
    console.log(`${model}: warming`); const r = await ready(model);
    out[model] = { atReady: r.proc, freeAtReady: r.mem?.availableMB, gen: await measure(model, { op: 'gen' }, 3) };
  }
  out.log = log;
  fs.writeFileSync(path.join(__dirname, 'results-why.json'), JSON.stringify(out, null, 1) + '\n');
  const mem = m => `server ${m.atReady?.rssMB} MB (own ${m.atReady?.anonMB}, mapped file ${m.atReady?.fileMB}), ${m.freeAtReady} MB free`;
  const f = rows => { const ok = rows.filter(r => !r.error); return `${median(ok.map(r => r.ms))} ms, ${median(ok.map(r => r.faults?.majflt))} disk faults, ${median(ok.map(r => r.faults?.readMB))} MB read${rows.length - ok.length ? `, ${rows.length - ok.length} failed` : ''}`; };
  console.log('\nLaya English Q4_0, one question (short / medium / long message):');
  for (const m of ['laya', 'laya_nr', 'laya_lm']) {
    console.log(`  ${m.padEnd(8)} ${mem(out[m])}`);
    for (const len of ['short', 'medium', 'long']) console.log(`    ${len.padEnd(7)} ~${median(out[m][len].map(r => r.inputTokens))} tokens: ${f(out[m][len])}`);
  }
  console.log('Granite Q4_K_M, ~100-token prompt + 16 generated tokens:');
  for (const m of ['granite', 'granite_nr', 'granite_lm']) {
    const g = out[m].gen.filter(r => !r.error);
    console.log(`  ${m.padEnd(11)} ${mem(out[m])}\n    ${f(out[m].gen)}, prompt ${median(g.map(r => r.promptTps))} tok/s, generation ${median(g.map(r => r.genTps))} tok/s`);
  }
}
main().catch(e => { console.error(e.message); fs.writeFileSync(path.join(__dirname, 'results-why-partial.json'), JSON.stringify(log, null, 1)); process.exitCode = 1; });
