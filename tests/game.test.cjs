const { test } = require('node:test');
const assert = require('node:assert/strict');
const game = require('../functions/lib/game.private');
const tools = require('../functions/tools/index.private');
const act = (s, name, args = {}) => game.act(s, { name, arguments: args });
function kitchen() {
  const s = game.newState();
  act(s, 'look', { thing: 'coat' });
  act(s, 'take', { item: 'key' });
  act(s, 'use', { item: 'key', target: 'door' });
  return s;
}
test('chair route works without a separate take', () => {
  const s = kitchen();
  act(s, 'use', { item: 'chair', target: 'fridge' });
  assert.equal(act(s, 'take', { item: 'sandwich' }).won, true);
});
test('broom route and locked door boundary', () => {
  const locked = game.newState();
  act(locked, 'use', { item: 'broom', target: 'sandwich' });
  assert.equal(locked.sandwichAt, 'fridge');
  const s = kitchen();
  act(s, 'use', { item: 'broom', target: 'sandwich' });
  assert.match(act(s, 'look', { thing: 'sandwich' }).fact, /floor/);
  assert.equal(act(s, 'take', { item: 'sandwich' }).won, true);
});
test('clues are opt-in or follow two unproductive turns', () => {
  const s = game.newState();
  assert.deepEqual(act(s, 'look', { thing: 'desk' }).hints, []);
  assert.deepEqual(act(s, 'take', { item: 'sandwich' }).hints, []);
  assert.equal(act(s, 'take', { item: 'sandwich' }).hints.length, 1);
  assert.equal(act(game.newState(), 'help').hints.length, 1);
});
test('authoritative fact survives rejected and accepted thoughts', () => {
  const r = { fact: 'The door opens.', hints: [] };
  for (const text of ['', 'I consider this a promising development in my lunch career.']) {
    assert.ok(tools.formatReply(r, text, null).startsWith(r.fact));
  }
  assert.equal(tools.formatReply(r, '', null).includes('🪡'), false);
});
test('no regex triggers and malformed or ungrounded calls are rejected', () => {
  assert.ok(tools.rawTools().every((t) => !t.triggers));
  for (const result of [
    { function_calls: [{ name: 'take', arguments: {} }] },
    { function_calls: [{ name: 'take', arguments: { item: 'key' } }], validation: { ungrounded: ['take.item'] } },
  ]) assert.equal(tools.plan('hello', { complete: () => ({ confidence: 1, ...result }) }).call, null);
});
test('restart clears both routes and cookie round trip preserves state', () => {
  const s = kitchen();
  act(s, 'use', { item: 'broom', target: 'sandwich' });
  assert.deepEqual(game.decode(game.encode(s)), s);
  act(s, 'restart');
  assert.deepEqual(s, game.newState());
});
