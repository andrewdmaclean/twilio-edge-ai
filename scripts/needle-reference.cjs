// Runs one of Needle's own frozen test suites (exported from the Python package) through our Node binding
// of the native engine; compare with scripts/needle_reference.py, which uses the official Python one.
// Usage: node scripts/needle-reference.cjs scripts/fixtures/productivity.json [model.cact]
// NEEDLE_LIB points at libneedle (default: the Python package cache from scripts/fetch-needle-engine.sh).
process.env.NEEDLE_TELEMETRY = '0';
process.env.DO_NOT_TRACK = '1';
const fs = require('fs');
const os = require('os');
const native = require('../functions/lib/needle.private.js');

const NEEDLE_LIB = process.env.NEEDLE_LIB || `${os.homedir()}/.cache/cactus-needle/v3/3.3.3/libneedle.dylib`;

const [suitePath, modelPath = 'hf/needle3.cact'] = process.argv.slice(2);
const suite = JSON.parse(fs.readFileSync(suitePath, 'utf8'));

(async () => {
  let t = Date.now();
  const needle = native.create({ libPath: NEEDLE_LIB, modelBytes: fs.readFileSync(modelPath), tools: suite.tools, system: suite.system });
  console.log(`load ${Date.now() - t} ms, ${suite.tools.length} tools`);
  let pass = 0;
  const confs = { right: [], wrong: [] };
  for (const c of suite.cases) {
    t = Date.now();
    const r = needle.complete(c.query);
    const ms = Date.now() - t;
    const got = (r.function_calls || []).map((x) => x.name).join();
    const want = c.calls.map((x) => x.name).join();
    const ok = got === want;
    if (ok) pass++;
    (ok ? confs.right : confs.wrong).push(r.confidence ?? 0);
    console.log(`${ok ? '✓' : '✗'} ${String(ms).padStart(4)} ms c=${(r.confidence ?? 0).toFixed(2)} [${c.category}] ${c.query} => ${JSON.stringify(r.function_calls)}`);
  }
  const avg = (a) => (a.length ? (a.reduce((x, y) => x + y, 0) / a.length).toFixed(2) : '-');
  console.log(`\npass ${pass}/${suite.cases.length} | mean conf when right ${avg(confs.right)}, when wrong ${avg(confs.wrong)}`);
})();
