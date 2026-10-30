// Plays the raccoon adventure end to end with Needle 3 (native) + SmolLM2, the way /sms and /voice will.
// Usage: node scripts/play.cjs                 runs the scripted playthrough below
//        node scripts/play.cjs -i              interactive: type commands yourself
// SMOL_DIR picks the SmolLM2 folder (default hf/smol). NEEDLE_LIB points at libneedle.
process.env.NEEDLE_TELEMETRY = '0';
process.env.DO_NOT_TRACK = '1';

const fs = require('fs');
const os = require('os');
const readline = require('readline');
const needleLib = require('../functions/lib/needle.private.js');
const smol = require('../functions/lib/smol.private.js');
const game = require('../functions/lib/game.private.js');
const { rawTools, SYSTEM, plan, narrationPrompt, describeCall, narrationOrFact, formatReply } = require('../functions/tools/index.private.js');

const SMOL_DIR = process.env.SMOL_DIR || 'hf/smol';
const NEEDLE_LIB = process.env.NEEDLE_LIB || `${os.homedir()}/.cache/cactus-needle/v3/3.3.3/libneedle.dylib`;

// Varied phrasing on purpose: Needle has to map each to the right call and arguments.
const SCRIPT = [
  ['hi', null],
  ['look around', 'look'],
  ['check out the desk', 'look'],
  ['grab the key', 'take'],
  ['what about that coat?', 'look'],
  ['inspect the coat', 'look'],
  ['take the key', 'take'],
  ['use the key on the kitchen door', 'use'],
  ['take the sandwich', 'take'],
  ['look at the fridge', 'look'],
  ['grab the chair', 'take'],
  ['push the chair against the fridge', 'use'],
  ['eat the sandwich', 'take'],
  ['take the sandwich', 'take'],
  ['play again', 'restart'],
];

(async () => {
  let t = Date.now();
  const needle = needleLib.create({ libPath: NEEDLE_LIB, modelBytes: fs.readFileSync('hf/needle3.cact'), tools: rawTools(), system: SYSTEM });
  const needleMs = Date.now() - t;
  t = Date.now();
  const model = await smol.load({
    modelBytes: fs.readFileSync(`${SMOL_DIR}/onnx/model_q4_e4.onnx`),
    tokenizerJson: JSON.parse(fs.readFileSync(`${SMOL_DIR}/tokenizer.json`, 'utf8')),
    tokenizerConfig: JSON.parse(fs.readFileSync(`${SMOL_DIR}/tokenizer_config.json`, 'utf8')),
    config: JSON.parse(fs.readFileSync(`${SMOL_DIR}/config.json`, 'utf8')),
  });
  console.log(`needle load ${needleMs} ms | smol load ${Date.now() - t} ms\n\n📖 ${game.INTRO}\n`);

  let state = game.newState();
  let correct = 0;
  let narrated = 0;
  const turn = async (text, expected) => {
    let t0 = Date.now();
    const p = plan(text, needle);
    const routeMs = Date.now() - t0;
    const r = game.act(state, p.call);
    state = r.state;
    t0 = Date.now();
    const g = await smol.generate(model, { ...narrationPrompt(r.fact), maxNewTokens: 24, deadline: Date.now() + 6000 });
    const genMs = Date.now() - t0;
    const out = narrationOrFact(r.fact, g.text);
    if (!out.usedFact) narrated++;
    const ok = expected === undefined ? true : (p.call?.name || null) === expected;
    if (ok) correct++;
    console.log(`${ok ? '✓' : '✗'} > ${text} (route ${routeMs} ms, gen ${genMs} ms)`);
    console.log(formatReply(r, g.text, p.call, { debug: process.env.DEBUG_CALLS !== '0' }) + '\n');

  };

  if (process.argv.includes('-i')) {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, prompt: '> ' });
    rl.prompt();
    for await (const line of rl) {
      if (line.trim()) await turn(line.trim());
      rl.prompt();
    }
    return;
  }
  for (const [text, expected] of SCRIPT) await turn(text, expected);
  console.log(`routing ${correct}/${SCRIPT.length} | narrated ${narrated}/${SCRIPT.length} (rest used the plain fact) | rss ${(process.memoryUsage().rss / 1e6).toFixed(0)} MB`);
})();
