const { test } = require('node:test');
const assert = require('node:assert/strict');
const { toolCallGrammar } = require('../games/shared/grammars.js');
const { check } = require('../games/shared/commands.js');
const variant = require('../experiments/prompt-variants/e-null.js');
const slotVariant = require('../experiments/prompt-variants/f-slot-examples.js');

test('nullable extraction keeps numeric grammar and game range validation', () => {
  const tools = variant.TOOLS['tanks-commands'];
  assert.match(toolCallGrammar(tools), /"angle\\": " \(int \| "null"\)/);
  assert.equal(check({ name: 'fire', arguments: { angle: 150, power: 50 } },
    variant.validationTools['tanks-commands']).kind, 'ask');
});

test('few-shot balancing separates incomplete placements from complete placements', () => {
  const row = (args) => ({ messages: [{}, {}, {
    content: `<tool_call>\n${JSON.stringify({ name: 'place', arguments: args })}\n</tool_call>`,
  }] });
  assert.notEqual(variant.exampleKind(row({ part: 'fan', relation: 'above', anchor: 'ball' })),
    variant.exampleKind(row({ part: 'fan', relation: null, anchor: null })));
});

test('placement examples distinguish an unnamed part from an unspecified location', () => {
  const row = (args) => ({ task: 'machine-commands', messages: [{}, {}, {
    content: `<tool_call>\n${JSON.stringify({ name: 'place', arguments: args })}\n</tool_call>`,
  }] });
  const cases = [
    { part: null, relation: 'above', anchor: 'fan' },
    { part: 'fan', relation: null, anchor: null },
    { part: null, relation: null, anchor: null },
    { part: 'fan', relation: 'above', anchor: 'ramp' },
    { part: 'fan', relation: 'below', anchor: 'ramp' },
    { part: 'fan', relation: 'left of', anchor: 'ramp' },
    { part: 'fan', relation: 'right of', anchor: 'ramp' },
  ];
  assert.equal(new Set(cases.map((args) => slotVariant.exampleKind(row(args)))).size, cases.length);
});
