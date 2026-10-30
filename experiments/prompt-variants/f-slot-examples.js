// F. E's nullable extraction prompt, with separate example buckets for each placement relation and
// missing-slot pattern. A generic "missing" bucket can select only missing-part examples.
const base = require('./e-null.js');

function exampleKind(row) {
  if (row.task !== 'machine-commands') return base.exampleKind(row);
  const text = row.messages[2].content;
  if (!text.startsWith('<tool_call>')) return base.exampleKind(row);
  const call = JSON.parse(text.split('\n')[1]);
  if (call.name !== 'place') return call.name;
  const missing = Object.entries(call.arguments).filter(([, value]) => value === null).map(([key]) => key);
  return missing.length ? `place:missing:${missing.join(',')}` : `place:${call.arguments.relation}`;
}

module.exports = { ...base, exampleKind };
