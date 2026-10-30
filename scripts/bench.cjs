// Local timing + memory check for SmolLM2, outside the Twilio runtime.
// Usage: node scripts/bench.cjs [path/to/model.onnx]
const fs = require('fs');
const path = require('path');
const smol = require('../functions/lib/smol.private.js');

const MODEL = process.argv[2] || 'hf/smol/onnx/model_q4.onnx';
const DIR = 'hf/smol';
const mb = (n) => `${(n / 1e6).toFixed(0)} MB`;
const rss = () => mb(process.memoryUsage().rss);

const prompts = ['hi! how are you?', 'What is the capital of France?', 'Give me a tip for sleeping better.'];

(async () => {
  console.log('start rss', rss());
  let t = Date.now();
  const modelBytes = fs.readFileSync(MODEL);
  console.log('read ms', Date.now() - t, 'size', mb(modelBytes.length), 'rss', rss());

  t = Date.now();
  const model = await smol.load({
    modelBytes,
    tokenizerJson: JSON.parse(fs.readFileSync(path.join(DIR, 'tokenizer.json'), 'utf8')),
    tokenizerConfig: JSON.parse(fs.readFileSync(path.join(DIR, 'tokenizer_config.json'), 'utf8')),
  });
  console.log('load ms', Date.now() - t, 'rss', rss());

  for (const user of prompts) {
    t = Date.now();
    const r = await smol.generate(model, { system: 'Be concise. Reply in one or two sentences.', user, maxNewTokens: 32 });
    const ms = Date.now() - t;
    console.log(`${ms} ms | ${r.promptTokens}+${r.tokens} tok | ${(r.tokens / (ms / 1000)).toFixed(1)} tok/s | ${r.stopReason} | rss ${rss()}`);
    console.log('   >', user, '=>', JSON.stringify(r.text));
  }
})();
