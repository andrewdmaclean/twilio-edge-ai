// Local quality comparison, not a Twilio performance benchmark.
// Uses the installed node-llama-cpp experiment's llama.cpp build for every model.
// Usage: node scripts/bench-game-quality.mjs [--sanity] [--models=label,label] [output-directory]
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sanity = process.argv.includes('--sanity');
const models = {
  falcon90: 'hf/falcon-tiny-gguf/Falcon-H1-Tiny-90M-Instruct-Q4_K_M.gguf',
  smol135: 'hf/smol-gguf/SmolLM2-135M-Instruct-Q4_K_M.gguf',
  smol360: 'hf/smol360-gguf/SmolLM2-360M-Instruct-Q4_K_M.gguf',
  lfm350: 'hf/liquid350-gguf/LFM2.5-350M-Q4_K_M.gguf',
  'lfm350-iq3': 'hf/liquid350-iq/LFM2.5-350M.i1-IQ3_M.gguf',
  'lfm350-iq2': 'hf/liquid350-iq/LFM2.5-350M.i1-IQ2_M.gguf',
};
const moveSchema = {
  type: 'object', properties: {
    angle: { enum: Array.from({ length: 91 }, (_, i) => i) },
    power: { enum: Array.from({ length: 101 }, (_, i) => i) },
  }, required: ['angle', 'power'], additionalProperties: false,
};
const shots = [
  { id: 'short', instruction: 'Last shot: angle 45, power 60. It landed short. Keep the angle and increase power by 5.', expected: { angle: 45, power: 65 } },
  { id: 'long', instruction: 'Last shot: angle 35, power 70. It went too far. Keep the angle and decrease power by 5.', expected: { angle: 35, power: 65 } },
  { id: 'clamp', instruction: 'Last shot: angle 40, power 98. It landed short. Keep the angle and increase power by 5, capped at 100.', expected: { angle: 40, power: 100 } },
  { id: 'copy', instruction: 'The player says: "Fire at angle 32 with power 74." Copy those numbers exactly.', expected: { angle: 32, power: 74 } },
];
const cases = shots.flatMap((shot) => ['plain', 'schema'].map((mode) => ({
  id: `${shot.id}-${mode}`, category: `move-${mode}`, maxTokens: 96,
  prompt: `Tank game. ${shot.instruction} Return only one JSON object with numeric keys angle and power, and no explanation.`,
  expected: shot.expected, ...(mode === 'schema' ? { schema: moveSchema } : {}),
})));
for (const [part, instruction] of [
  ['fan', 'The ball needs to be pushed upward by airflow. Select the fan rather than the ramp.'],
  ['ramp', 'The ball needs to roll downhill on a sloped surface. Select the ramp rather than the fan.'],
]) cases.push({
  id: `piece-${part}`, category: 'piece-schema', maxTokens: 96,
  prompt: `Machine puzzle. ${instruction} Return JSON with part and a short hint explaining how to use it.`,
  expectedPart: part,
  schema: { type: 'object', properties: { part: { enum: ['ramp', 'fan'] }, hint: { type: 'string', maxLength: 100 } }, required: ['part', 'hint'], additionalProperties: false },
});
cases.push(
  { id: 'banter-short', category: 'manual-dialogue', maxTokens: 64, prompt: 'You are Pip, a cheerful toy tank. Your last shot fell short of the target. Player says: "You missed!" Reply in one playful sentence. Mention increasing power on your next shot. Do not claim you hit the target.' },
  { id: 'banter-long', category: 'manual-dialogue', maxTokens: 64, prompt: 'You are Pip, a cheerful toy tank. Your last shot went past the target. Player says: "Too far!" Reply in one playful sentence. Mention decreasing power on your next shot. Do not claim you hit the target.' },
  { id: 'original-tank', category: 'manual-gameplay', maxTokens: 96, prompt: 'Tank game. Enemy left 440px, higher 40px. Wind left 3. Last shot 35px short. Reply with one playful sentence and ANGLE n POWER n.' },
  { id: 'original-machine', category: 'manual-puzzle', maxTokens: 256, prompt: 'Create one solvable puzzle to get a ball into a bucket. Parts only: ball, ramp, bucket, rope, pulley, trampoline, fan. Use <=3 movable parts. Reply JSON only: goal, parts, hint.' },
);
const sanityCases = [
  { id: 'add', category: 'arithmetic-control', maxTokens: 32, prompt: 'What is 60 + 5? Reply with only the number.', expectedNumber: 65 },
  { id: 'subtract', category: 'arithmetic-control', maxTokens: 32, prompt: 'What is 70 - 5? Reply with only the number.', expectedNumber: 65 },
  { id: 'fewshot-long', category: 'fewshot-control', maxTokens: 96, prompt: 'Adjust tank power: short means add 5; long means subtract 5. Keep the angle. Examples:\nInput: angle 40 power 50, short. Output: {"angle":40,"power":55}\nInput: angle 20 power 80, long. Output: {"angle":20,"power":75}\nInput: angle 35 power 70, long. Output only the JSON:', expected: { angle: 35, power: 65 } },
  { id: 'code-owned-move', category: 'copy-control', maxTokens: 96, prompt: 'Tank game. The game code has calculated the next shot: angle 45, power 65. Return only one JSON object with angle and power, copying those numbers exactly.', expected: { angle: 45, power: 65 }, schema: moveSchema },
];
const selectedCases = sanity ? sanityCases : cases;

function check(test, text) {
  if (test.expectedNumber !== undefined) return { pass: text.trim() === String(test.expectedNumber), expectedNumber: test.expectedNumber };
  if (!test.expected && !test.expectedPart) return { pass: null, note: 'Requires manual review; no simulator or solver is run.' };
  let parsed;
  try { parsed = JSON.parse(text); } catch { return { pass: false, validJson: false, reason: 'Output is not a standalone JSON value.' }; }
  const object = parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed);
  if (test.expected) {
    const correct = object && Object.entries(test.expected).every(([k, v]) => parsed[k] === v);
    const exactKeys = object && Object.keys(parsed).sort().join(',') === 'angle,power';
    return { pass: correct && exactKeys, validJson: true, correctValues: correct, expected: test.expected };
  }
  const pass = object && parsed.part === test.expectedPart && typeof parsed.hint === 'string' && parsed.hint.trim().length > 0;
  return { pass, validJson: true, expectedPart: test.expectedPart, note: 'Checks selected part and nonempty hint, not hint meaning or physics.' };
}

async function worker(label) {
  const { getLlama, LlamaChatSession } = await import('../experiments/twilio-node-llama-cpp/node_modules/node-llama-cpp/dist/index.js');
  const modelPath = path.join(root, models[label]);
  const hash = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(modelPath)) hash.update(chunk);
  const started = performance.now();
  // The installed Mac build includes Metal, but gpuLayers: 0 keeps all model layers on CPU.
  const llama = await getLlama({ gpu: process.platform === 'darwin' ? 'metal' : false, build: 'never', skipDownload: true, maxThreads: 1, ramPadding: 0, progressLogs: false });
  let model, context;
  const emit = (record) => console.log(JSON.stringify({ model: label, ...record }));
  try {
    model = await llama.loadModel({ modelPath, gpuLayers: 0, useMmap: true });
    context = await model.createContext({ contextSize: 1024, sequences: 1, batchSize: 64, threads: 1, flashAttention: false });
    emit({ type: 'load', date: new Date().toISOString(), modelPath: models[label], modelBytes: fs.statSync(modelPath).size, sha256: hash.digest('hex'), runtime: 'node-llama-cpp 3.22.2 / llama.cpp v0.7.0', platform: process.platform, arch: process.arch, node: process.version, backend: llama.gpu, gpuLayers: model.gpuLayers, cpuThreads: 1, contextSize: context.contextSize, loadMs: performance.now() - started, rssBytes: process.memoryUsage().rss });
    const sequence = context.getSequence();
    for (const seed of [42, 123]) {
      for (const test of selectedCases) {
        await sequence.clearHistory();
        const session = new LlamaChatSession({ contextSequence: sequence, systemPrompt: 'Follow the user instructions carefully.', autoDisposeSequence: false });
        try {
          const grammar = test.schema ? await llama.createGrammarForJsonSchema(test.schema) : undefined;
          const t = performance.now();
          const result = await session.promptWithMeta(test.prompt, { grammar, maxTokens: test.maxTokens, temperature: 0.2, topK: 20, topP: 0.9, seed, signal: AbortSignal.timeout(60000) });
          emit({ type: 'completion', id: test.id, category: test.category, seed, prompt: test.prompt, systemPrompt: 'Follow the user instructions carefully.', schema: test.schema, chatWrapper: session.chatWrapper.constructor.name, chatTemplateSha256: crypto.createHash('sha256').update(model.fileInfo.metadata.tokenizer?.chat_template || '').digest('hex'), temperature: 0.2, topK: 20, topP: 0.9, maxTokens: test.maxTokens, text: result.responseText, stopReason: result.stopReason, elapsedMs: performance.now() - t, rssBytes: process.memoryUsage().rss, score: check(test, result.responseText) });
        } catch (error) {
          emit({ type: 'error', id: test.id, category: test.category, seed, error: String(error.stack), score: { pass: test.expected || test.expectedPart || test.expectedNumber !== undefined ? false : null } });
        } finally { session.dispose({ disposeSequence: false }); }
      }
    }
  } finally {
    if (context) await context.dispose();
    if (model) await model.dispose();
    await llama.dispose();
  }
}

async function main() {
  if (process.argv[2] === '--worker') return worker(process.argv[3]);
  const labels = process.argv.find((arg) => arg.startsWith('--models='))?.slice('--models='.length).split(',') || ['falcon90', 'smol135', 'smol360', 'lfm350'];
  for (const label of labels) if (!Object.hasOwn(models, label)) throw new Error(`Unknown model: ${label}`);
  const outDir = path.resolve(process.argv.slice(2).find((arg) => !arg.startsWith('--')) || (sanity ? 'docs/benchmarks/game-quality-q4-sanity' : 'docs/benchmarks/game-quality-q4'));
  fs.mkdirSync(outDir, { recursive: true });
  const summary = [];
  for (const label of labels) {
    const file = models[label];
    if (!fs.existsSync(path.join(root, file))) throw new Error(`Missing model: ${file}`);
    console.log(`Testing ${label} (${selectedCases.length * 2} replies)...`);
    const output = fs.openSync(path.join(outDir, `${label}.jsonl`), 'wx');
    const errors = fs.openSync(path.join(outDir, `${label}.stderr.log`), 'wx');
    const code = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [fileURLToPath(import.meta.url), '--worker', label, ...(sanity ? ['--sanity'] : [])], { cwd: root, stdio: ['ignore', output, errors] });
      child.on('error', reject);
      child.on('exit', resolve);
    });
    fs.closeSync(output); fs.closeSync(errors);
    if (code !== 0) throw new Error(`${label} worker failed (${code}); inspect ${outDir}/${label}.stderr.log`);
    const rows = fs.readFileSync(path.join(outDir, `${label}.jsonl`), 'utf8').trim().split('\n').map(JSON.parse);
    const objective = rows.filter((r) => typeof r.score?.pass === 'boolean');
    const categories = {};
    for (const row of objective) {
      categories[row.category] ||= { passed: 0, total: 0 };
      categories[row.category].total++;
      categories[row.category].passed += Number(row.score.pass);
    }
    const entry = { model: label, passed: objective.filter((r) => r.score.pass).length, total: objective.length, categories, errors: rows.filter((r) => r.type === 'error').length };
    summary.push(entry);
    console.log(JSON.stringify(entry));
  }
  fs.writeFileSync(path.join(outDir, 'summary.json'), JSON.stringify({ note: `Local Mac quality smoke test. Two fixed seeds, ${selectedCases.length} prompts each. Grammar-assisted scores are separate; valid JSON is not game correctness. No puzzle solver or Twilio performance test.`, results: summary }, null, 2) + '\n');
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
