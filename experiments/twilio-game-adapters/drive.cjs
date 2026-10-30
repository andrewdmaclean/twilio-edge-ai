// Drive the temporary test Service: load, start each setup, warm each prompt prefix, run the fixed cases.
// Usage: node drive.cjs https://SERVICE-DOMAIN.twil.io DEPLOY_DIR [results.json]
const fs = require('node:fs'), path = require('node:path');
const { cases } = require('./cases.cjs');
const [url, deployDir, outFile = path.join(__dirname, 'results.json')] = process.argv.slice(2);
const key = /TEST_KEY=(\w+)/.exec(fs.readFileSync(path.join(deployDir, '.env'), 'utf8'))[1];
const results = [];
async function call(params, body) {
  const t = Date.now();
  const r = await fetch(`${url}/test?` + new URLSearchParams({ key, ...params }), body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
  const text = await r.text();
  let out; try { out = JSON.parse(text); if (typeof out === 'string') out = JSON.parse(out); } catch { out = { error: `HTTP ${r.status}, non-JSON body (${text.length} bytes): ${text.slice(0, 200)}` }; }
  out.wallMs = Date.now() - t; results.push({ params, ...out });
  fs.writeFileSync(outFile, JSON.stringify(results, null, 1) + '\n');
  return out;
}
const show = (label, o) => console.log(label.padEnd(26), o.error ? 'ERROR ' + o.error.slice(0, 160) :
  `${String(o.ms).padStart(5)}ms  mem ${o.totalMB}MB (server ${o.serverMB}, peak ${o.serverPeakMB})` + (o.raw !== undefined ? (o.passes !== undefined ? `  ${o.passes} passes, ${o.forcedChars} chars typed by code` : `  prompt ${o.promptN}tok/${o.promptMs}ms gen ${o.genN}tok/${o.genMs}ms`) + `  ${JSON.stringify(o.raw).slice(0, 60)}` : '') + (o.availableMB !== undefined ? `  free ${o.availableMB}MB` : '') + (o.processed !== undefined ? `  warmed ${o.processed}/${o.promptTokens} tok` : ''));
(async () => {
  const all = cases(), local = fs.existsSync(path.join(__dirname, 'local-outputs.json')) ? JSON.parse(fs.readFileSync(path.join(__dirname, 'local-outputs.json'))) : null;
  for (const part of (process.env.PARTS || '0,1').split(',').filter(Boolean).map(Number)) show(`load ${part}`, await call({ phase: 'load', part }));
  const setups = { tanks: c => c.task === 'twill' || (c.task === 'command' && c.game === 'tanks'), machine: c => c.task === 'designer' || (c.task === 'command' && c.game === 'machine'), all: () => true };
  // RUNS: server settings to compare, e.g. [{"setup":"tanks"},{"setup":"tanks","mmap":"0"}].
  const runs = JSON.parse(process.env.RUNS || '[{"setup":"tanks"},{"setup":"machine"}]');
  for (const run of runs) {
    const setup = run.setup, wants = setups[setup];
    const s = await call({ phase: 'start', ...run }); show(`start ${JSON.stringify(run)}`, s);
    if (s.error) continue;
    const warmed = new Set();
    for (const [i, c] of all.entries()) {
      if (!wants(c)) continue;
      const slot = c.task === 'command' ? 'command:' + c.game : c.task;
      // First case per slot: cache the prompt in chunks of 120 tokens, as a game would at startup.
      if (!warmed.has(slot)) { warmed.add(slot); for (let n = 120; n < 400; n += 120) { const w = await call({ phase: 'warm', tokens: n }, { case: c }); show(`  warm ${slot} ${n}`, w); if (w.error || w.processed === 0 || n >= w.promptTokens) break; } }
      const o = await call({ phase: 'case' }, { case: c }); show(`  ${c.task}${c.game ? ':' + c.game : ''} #${i}`, o);
      if (local && o.raw !== undefined) o.sameAsLocal = o.raw === local[i];
    }
  }
  fs.writeFileSync(outFile, JSON.stringify(results, null, 1) + '\n');
  console.log('saved', outFile);
})();
