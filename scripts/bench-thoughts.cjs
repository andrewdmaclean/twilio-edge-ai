// One process per model keeps memory comparisons independent. JSONL output is reviewable.
const fs = require('node:fs');
const smol = require('../functions/lib/smol.private');
const { narrationPrompt, narrationOrFact } = require('../functions/tools/index.private');
const facts = require('./fixtures/thought-facts.json');
(async () => {
  const dir = process.argv[2] || 'hf/smol';
  const start = performance.now();
  const read = (f) => JSON.parse(fs.readFileSync(`${dir}/${f}`, 'utf8'));
  const config = read('config.json');
  const runner = config.model_type === 'granitemoehybrid' ? require('../functions/lib/granite.private') : config.model_type === 'lfm2' ? require('../functions/lib/liquid.private') : smol;
  const modelFile = process.env.MODEL_FILE || (['lfm2', 'qwen3', 'qwen2', 'granitemoehybrid'].includes(config.model_type) ? `${dir}/onnx/model_q4.onnx` : `${dir}/onnx/model_q4_e4.onnx`);
  const model = await runner.load({ modelBytes: modelFile, tokenizerJson: read('tokenizer.json'), tokenizerConfig: read('tokenizer_config.json'), config });
  const graphBytes = fs.statSync(modelFile).size;
  const externalBytes = fs.existsSync(modelFile + '_data') ? fs.statSync(modelFile + '_data').size : 0;
  console.log(JSON.stringify({ model: dir, modelFile, modelBytes: graphBytes + externalBytes, graphBytes, externalBytes, loadMs: performance.now() - start, rss: process.memoryUsage().rss, runtime: 'onnxruntime-node', cpuThreads: 1, sampling: {temperature:0, topK:20, repetitionPenalty:1.3, noRepeatNgram:3}, modelType: config.model_type, thinking: config.model_type === 'qwen3' ? false : undefined }));
  const times = [];
  for (const fact of facts) {
    const t = performance.now();
    const out = await runner.generate(model, { ...narrationPrompt(fact), maxNewTokens: 24, deadline: Date.now() + 6000, sampling: { temperature: 0, topK: 20, repetitionPenalty: 1.3, noRepeatNgram: 3 } });
    const ms = performance.now() - t;
    times.push(ms);
    console.log(JSON.stringify({ fact, ...out, accepted: !narrationOrFact(fact, out.text).usedFact, ms, rss: process.memoryUsage().rss }));
  }
  times.sort((a,b) => a-b);
  console.log(JSON.stringify({ model: dir, medianMs: times[Math.floor(times.length / 2)], maxMs: times.at(-1), maxRSS: process.resourceUsage().maxRSS, note: 'Automatic acceptance is not a semantic correctness or humour score. Review each output.' }));
  await model.session.release();
})().catch((e) => { console.error(e); process.exitCode = 1; });
