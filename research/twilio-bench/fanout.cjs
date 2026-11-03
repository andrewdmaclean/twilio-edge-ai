// Run 4: can parallel Function copies answer several decision questions in the time of one? Each copy has its own
// 0.29 of a core. Warms N copies by keeping N calls in flight at once (Twilio starts a copy per concurrent call), then
// times N questions sent one after another against N sent at the same time.
// Usage: node fanout.cjs https://<domain>/bench [N=4] [model=laya]   (key from .deploy/bench/.env)
const fs = require('node:fs'), path = require('node:path');
const url = process.argv[2], N = Number(process.argv[3] || 4), model = process.argv[4] || 'laya';
const key = /^BENCH_KEY=(.+)$/m.exec(fs.readFileSync(path.join(__dirname, '../../.deploy/bench/.env'), 'utf8'))[1];
const log = [];
async function call(q) {
  const t = Date.now();
  try {
    const r = await fetch(`${url}?${new URLSearchParams({ key, model, ...q })}`, { signal: AbortSignal.timeout(20000) }), text = await r.text();
    let b; try { b = JSON.parse(text); } catch { b = { error: `not JSON (${r.status})` }; }
    const e = { q, http: r.status, wall: Date.now() - t, ...b }; log.push(e); return e;
  } catch (e) { const x = { q, error: e.message, wall: Date.now() - t }; log.push(x); return x; }
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function main() {
  // Warm: waves of N concurrent status calls; each call advances the warm-up of whichever copy it lands on.
  const t0 = Date.now();
  for (let wave = 1; wave <= 20; wave++) {
    const rs = await Promise.all(Array.from({ length: N }, () => call({ op: 'status' })));
    const ready = rs.filter(r => r.status?.ready).length;
    console.log(`warm wave ${wave}: ${ready}/${N} ready (${rs.map(r => r.status?.ready ? 'ready' : r.warming?.step ?? 'err').join(', ')})`);
    if (ready === N) break;
  }
  console.log(`warm-up of ${N} copies: ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  const out = { N, model, sequential: [], parallel: [] };
  for (let round = 0; round < 3; round++) {
    await sleep(1500);
    let t = Date.now(); const seq = [];
    for (let i = 0; i < N; i++) seq.push(await call({ op: 'probe', len: 'short' }));
    out.sequential.push({ total: Date.now() - t, each: seq.map(r => r.ms ?? r.error) });
    await sleep(1500);
    t = Date.now(); const par = await Promise.all(Array.from({ length: N }, () => call({ op: 'probe', len: 'short' })));
    out.parallel.push({ total: Date.now() - t, each: par.map(r => r.ms ?? r.error), warming: par.filter(r => r.warming).length });
    console.log(`round ${round + 1}: ${N} in a row ${out.sequential[round].total} ms [${out.sequential[round].each}]   ${N} at once ${out.parallel[round].total} ms [${out.parallel[round].each}]`);
  }
  out.log = log;
  fs.writeFileSync(path.join(__dirname, `results-fanout-${model}-${N}.json`), JSON.stringify(out, null, 1) + '\n');
}
main().catch(e => { console.error(e.message); process.exitCode = 1; });
