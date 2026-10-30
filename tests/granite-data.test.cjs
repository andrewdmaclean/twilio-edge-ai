const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { prepare, key } = require('../scripts/prepare-granite-commands.cjs');

test('normalized duplicate inputs stay in the holdout and conflicting labels fail preparation', () => {
  const row = (input, output = '<no_call>') => ({ task: 'tanks-commands', messages: [{}, { content: input }, { content: output }] });
  const input = { fresh: [], test: [row('ANGLE forty five')], validation: [], train: [row('angle 45'), row('thanks')] };
  const result = prepare(input, 0);
  assert.equal(result.splits.train.length, 1);
  assert.equal(result.splits.test.length, 1);
  assert.equal(JSON.parse(result.splits.train[0].messages[2].content.split('\n')[1]).name, 'not_a_command');
  input.train[0] = row('angle 45', '<tool_call>\n{"name":"fire","arguments":{"angle":45,"power":null}}\n</tool_call>');
  assert.throws(() => prepare(input, 0), /Conflicting labels/);
});

test('prepared training inputs have no overlap with validation, test or fresh phrasing', () => {
  const dir = 'hf/granite-commands-mlx/data';
  if (!fs.existsSync(dir)) return;
  const read = (split) => fs.readFileSync(`${dir}/${split}.jsonl`, 'utf8').trim().split('\n').map(JSON.parse);
  const train = new Set(read('train').map(key));
  for (const split of ['validation', 'test', 'fresh']) {
    for (const row of read(split)) assert.equal(train.has(key(row)), false, row.messages[1].content);
  }
});
