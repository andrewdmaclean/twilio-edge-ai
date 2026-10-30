// Small, repeatable Cactus quality/speed check using the two current game workloads.
// Usage: node scripts/bench-cactus-games.cjs <bundle-dir> <lib-path> [results.jsonl]
const fs = require('node:fs');
const path = require('node:path');
process.env.CACTUS_NO_CLOUD_TELE = '1';
const { create } = require('../functions/lib/cactus.private');

const modelPath = process.argv[2];
const libPath = process.argv[3] || process.env.CACTUS_LIB;
if (!modelPath || !libPath) {
  console.error('Usage: node scripts/bench-cactus-games.cjs <bundle-dir> <lib-path> [results.jsonl]');
  process.exit(1);
}
const output = process.argv[4];
if (output) fs.mkdirSync(path.dirname(output), { recursive: true });
const emit = (record) => {
  const line = JSON.stringify(record);
  console.log(line);
  if (output) fs.appendFileSync(output, line + '\n');
};
const started = performance.now();
const model = create({ libPath, modelPath, defaults: { max_tokens: 22, temperature: 0.2, top_p: 0.85 } });
emit({ type: 'load', modelPath, libPath, date: new Date().toISOString(), arch: process.arch, platform: process.platform, node: process.version, loadMs: performance.now() - started, rssBytes: process.memoryUsage().rss, cloudHandoff: false, note: 'Local benchmark; different runtime versions may use different execution paths. Cactus ram_usage_mb is not total Function memory.' });

const cases = [
  {
    id: 'chat', game: 'shared', maxTokens: 16,
    messages: [{ role: 'user', content: 'Say hello as Pip, a cheerful toy tank, in one short sentence.' }],
  },
  {
    id: 'shot', game: 'Tiny Tanks', maxTokens: 16,
    messages: [{ role: 'user', content: 'Tank game. Last shot: angle 45 power 60, landed short. Keep angle 45 and increase power. Output only: angle N power N.' }],
  },
  {
    id: 'banter', game: 'Tiny Tanks', maxTokens: 24,
    messages: [{ role: 'user', content: 'You are Pip, a friendly tank opponent. Your last shot fell short. Player says: "You missed!" Reply playfully in one short sentence about trying again.' }],
  },
  {
    id: 'piece', game: 'The Incredible Machine', maxTokens: 32,
    messages: [{ role: 'user', content: 'Machine puzzle. Goal: guide a ball into a bucket. Choose a ramp or fan. Output one JSON object only, using this format: {"part":"ramp","hint":"Guide the ball"}' }],
  },
  {
    id: 'original-tank', maxTokens: 40,
    game: 'Tiny Tanks',
    messages: [{ role: 'user', content: 'Tank game. Enemy left 440px, higher 40px. Wind left 3. Last shot 35px short. Reply with one playful sentence and ANGLE n POWER n.' }],
  },
  {
    id: 'original-machine', maxTokens: 40,
    game: 'The Incredible Machine',
    messages: [{ role: 'user', content: 'Create one solvable puzzle to get a ball into a bucket. Parts only: ball, ramp, bucket, rope, pulley, trampoline, fan. Use <=3 movable parts. Reply JSON only: goal, parts, hint.' }],
  },
  {
    id: 'shot-example', game: 'Tiny Tanks', maxTokens: 20,
    messages: [{ role: 'user', content: 'Complete the tank adjustment. Copy the output format.\nLast: angle 40 power 50. Short. Next: angle 40 power 55\nLast: angle 35 power 70. Long. Next: angle 35 power 65\nLast: angle 45 power 60. Short. Next:' }],
  },
  {
    id: 'banter-example', game: 'Tiny Tanks', maxTokens: 24,
    messages: [{ role: 'user', content: 'You are Pip, a friendly toy tank. Reply to the player in one playful line. Stay with the stated result.\nResult: shot short. Player: Missed again! Pip: A little more power should do it!\nResult: shot long. Player: You went too far! Pip:' }],
  },
];

try {
  for (const test of cases) {
    if (process.env.BENCH_CASES && !process.env.BENCH_CASES.split(',').includes(test.id)) continue;
    model.reset();
    const start = performance.now();
    const result = model.complete(test.messages, { max_tokens: test.maxTokens });
    if (result.cloud_handoff) throw new Error('Cloud handoff is not allowed in this benchmark');
    emit({ type: 'completion', id: test.id, game: test.game, messages: test.messages, maxTokens: test.maxTokens, elapsedMs: performance.now() - start, rssBytes: process.memoryUsage().rss, maxRssKiB: process.resourceUsage().maxRSS, result });
  }
} finally {
  model.destroy();
}
