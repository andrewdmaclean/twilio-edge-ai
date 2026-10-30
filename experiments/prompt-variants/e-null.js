// E. Keep Granite's native tools, but make missing-value instructions and examples agree.
// These are extraction schemas: copy out-of-range numbers; the game's original tools validate them.
const { TOOLS: BASE, SYSTEM: BASE_SYSTEM } = require('./b-cues.js');

const TOOLS = structuredClone(BASE);
for (const tools of Object.values(TOOLS)) {
  for (const { function: f } of tools) {
    if (f.name === 'ask_player') {
      f.description = 'Ask only when the intended action is unclear. For a known action with missing arguments, call that action with null values.';
      continue;
    }
    for (const spec of Object.values(f.parameters.properties)) {
      spec.type = [spec.type, 'null'];
      if (spec.enum) spec.enum.push(null);
      delete spec.minimum;
      delete spec.maximum;
    }
    if (f.name === 'fire') f.description = 'Fire a shot. Copy the angle and power, even if outside game limits. A missing angle or power is null.';
    if (f.name === 'move') f.description = 'Move or drive the tank. Copy direction and distance. A missing direction or distance is null.';
    if (f.name === 'place') f.description += ' Copy the part being placed, its relation, and the anchor part. Each missing value is null; never choose a location for the player.';
  }
}

const SYSTEM = Object.fromEntries(Object.entries(BASE_SYSTEM).map(([task, text]) => [task,
  `${text} If an argument is not stated, write null in that argument. Still call the intended tool. Never fill missing values from examples. Copy numbers even outside game limits; the game validates them.`]));

// Balance complete and incomplete calls separately, rather than counting both as one tool kind.
function exampleKind(row) {
  const text = row.messages[2].content;
  if (text === '<no_call>') return 'none';
  if (!text.startsWith('<tool_call>')) return 'ask';
  const call = JSON.parse(text.split('\n')[1]);
  const missing = Object.values(call.arguments).some((v) => v === null);
  return `${call.name}:${missing ? 'missing' : 'complete'}`;
}

module.exports = { TOOLS, SYSTEM, passTools: true, exampleKind, validationTools: BASE };
