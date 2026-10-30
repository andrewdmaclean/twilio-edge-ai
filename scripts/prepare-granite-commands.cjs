// Prepare a separate command dataset without altering the original four-job data.
const fs = require('node:fs');
const path = require('node:path');
const { normalize } = require('../games/shared/commands.js');
const { SYSTEM } = require('../experiments/prompt-variants/i-commands-lora.js');
const fresh = require('./fixtures/granite-command-generalization.cjs');

const callText = (call) => `<tool_call>\n${JSON.stringify(call).replace(/":/g, '": ').replace(/,"/g, ', "')}\n</tool_call>`;
function canonical(row) {
  const output = row.messages[2].content;
  const call = output === '<no_call>' ? { name: 'not_a_command', arguments: {} }
    : output.startsWith('<tool_call>') ? JSON.parse(output.split('\n')[1])
    : { name: 'ask_player', arguments: { question: output } };
  return { task: row.task, messages: [{ role: 'system', content: SYSTEM[row.task] },
    { role: 'user', content: normalize(row.messages[1].content) }, { role: 'assistant', content: callText(call) }] };
}
const key = (row) => `${row.task}|${normalize(row.messages[1].content)}`;
function kind(row) {
  const call = JSON.parse(row.messages[2].content.split('\n')[1]);
  const missing = Object.keys(call.arguments).filter((k) => call.arguments[k] === null);
  return `${row.task}|${call.name}|${missing.join(',')}`;
}
function prepare(source, minimumMissing = 64) {
  const seen = new Map();
  const splits = {};
  const dropped = {};
  for (const split of ['fresh', 'test', 'validation', 'train']) {
    splits[split] = [];
    dropped[split] = 0;
    for (const raw of source[split]) {
      if (!SYSTEM[raw.task]) continue;
      const row = canonical(raw);
      const id = key(row);
      if (seen.has(id)) {
        if (seen.get(id) !== row.messages[2].content) throw new Error(`Conflicting labels: ${id}`);
        dropped[split]++;
        continue;
      }
      seen.set(id, row.messages[2].content);
      splits[split].push(row);
    }
  }
  const uniqueTrain = splits.train.length;
  const groups = new Map();
  for (const row of splits.train) {
    const k = kind(row);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(row);
  }
  // Repeat only training examples of rare missing-slot patterns. Holdouts are never repeated or sampled.
  for (const [k, rows] of groups) {
    if (!k.endsWith('|') && rows.length < minimumMissing) {
      for (let i = rows.length; i < minimumMissing; i++) splits.train.push(rows[(i - rows.length) % rows.length]);
    }
  }
  return { splits, audit: { uniqueTrain, trainWithRepeats: splits.train.length, minimumMissing,
    dropped, counts: Object.fromEntries(Object.entries(splits).map(([s, rows]) => [s, rows.length])),
    groupsBeforeRepeating: Object.fromEntries([...groups].map(([k, rows]) => [k, rows.length])) } };
}

if (require.main === module) {
  const input = process.argv[2] || 'data/granite-games';
  const output = process.argv[3] || 'hf/granite-commands-mlx/data';
  const source = Object.fromEntries(['train', 'validation', 'test'].map((split) => [split,
    fs.readFileSync(path.join(input, `${split}.jsonl`), 'utf8').trim().split('\n').map(JSON.parse)]));
  source.fresh = fresh.map(({ task, text, call }) => ({ task, messages: [{}, { content: text }, { content: callText(call) }] }));
  const { splits, audit } = prepare(source);
  fs.mkdirSync(output, { recursive: true });
  for (const [split, rows] of Object.entries(splits)) {
    const text = rows.map((row) => JSON.stringify(row)).join('\n') + '\n';
    fs.writeFileSync(path.join(output, `${split}.jsonl`), text);
    if (split === 'validation') fs.writeFileSync(path.join(output, 'valid.jsonl'), text);
  }
  fs.writeFileSync(path.join(output, 'audit.json'), JSON.stringify(audit, null, 2) + '\n');
  console.log(JSON.stringify(audit, null, 2));
}

module.exports = { canonical, key, kind, prepare };
