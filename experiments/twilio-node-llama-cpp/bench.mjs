import fs from 'node:fs';
import engine from './engine.cjs';

const started = performance.now();
const state = await engine.load(process.argv[2] || 'hf/liquid350-gguf/LFM2.5-350M-Q4_K_M.gguf');
const emit = (value) => console.log(JSON.stringify(value));
emit({ type: 'load', runtime: 'node-llama-cpp 3.22.2', gpu: state.llama.gpu,
  loadMs: performance.now() - started, rssBytes: process.memoryUsage().rss,
  arch: process.arch, node: process.version });
const cases = [
  { id: 'chat', prompt: 'Say hello as Pip, a cheerful toy tank, in one short sentence.', maxTokens: 24 },
  { id: 'tank', prompt: 'Last shot: angle 45 power 60, landed short. Keep angle 45 and increase power. Return JSON with angle and power.', maxTokens: 32,
    schema: { type: 'object', properties: { angle: { enum: Array.from({ length: 91 }, (_, i) => i) },
      power: { enum: Array.from({ length: 101 }, (_, i) => i) } } } },
  { id: 'banter', prompt: 'You are Pip, a friendly tank opponent. Your last shot fell short. Player says: "You missed!" Reply playfully in one short sentence about trying again.', maxTokens: 24 },
  { id: 'machine', prompt: 'Goal: guide a ball into a bucket. Choose a ramp or fan. Return JSON with part and a short hint.', maxTokens: 40,
    schema: { type: 'object', properties: { part: { enum: ['ramp', 'fan'] }, hint: { type: 'string', maxLength: 60 } } } },
];
try {
  for (const test of cases) {
    const result = await engine.complete(state, { ...test, deadlineMs: 15000 });
    emit({ type: 'completion', id: test.id, ...result, rssBytes: process.memoryUsage().rss,
      maxRssKiB: process.resourceUsage().maxRSS });
  }
} finally {
  await state.context.dispose();
  await state.model.dispose();
  await state.llama.dispose();
}
