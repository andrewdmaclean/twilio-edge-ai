const { test } = require('node:test');
const assert = require('node:assert/strict');
const { chatPrompt } = require('../functions/lib/smol.private');
test('Qwen3 non-thinking template closes an empty thinking block before generation', () => {
  const prompt = chatPrompt('system', 'user', [['example', 'reply']], 'qwen3');
  assert.ok(prompt.endsWith('<|im_start|>assistant\n<think>\n\n</think>\n\n'));
  assert.ok(prompt.includes('<|im_start|>assistant\nreply<|im_end|>'));
  assert.equal(chatPrompt('system', 'user').includes('<think>'), false);
});
