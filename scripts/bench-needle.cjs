// Evaluate exact tools AND canonical arguments, including negation and unrelated chat.
process.env.NEEDLE_TELEMETRY = '0';
const fs = require('node:fs');
const os = require('node:os');
const { create } = require('../functions/lib/needle.private');
const { rawTools, SYSTEM, plan } = require('../functions/tools/index.private');
const { canonical } = require('../functions/lib/game.private');
const cases = require('./fixtures/game-commands.json');
const needle = create({ libPath: process.env.NEEDLE_LIB || `${os.homedir()}/.cache/cactus-needle/v3/3.3.3/libneedle.dylib`, modelBytes: fs.readFileSync('hf/needle3.cact'), tools: rawTools(), system: SYSTEM });
let correct = 0;
for (const [text, name, args = {}] of cases) {
  const start = performance.now();
  const { call, confidence } = plan(text, needle);
  const ok = (call?.name || null) === name && Object.entries(args).every(([key, value]) => canonical(call?.arguments[key]) === value);
  correct += Number(ok);
  console.log(JSON.stringify({ ok, text, expected: { name, args }, call, confidence, ms: Math.round(performance.now() - start) }));
}
console.log(`${correct}/${cases.length} exact actions`);
process.exitCode = correct === cases.length ? 0 : 1;
