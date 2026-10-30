const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { commandRows, opponentRows, puzzleRows } = require('./gen-game-training-v2.cjs');
const { VERSION, finalCompletion } = require('./training-contract.cjs');
const { normalize } = require('../games/shared/commands');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
function prepare(rows) {
  const splitFamilies = new Map(), seen = new Map(), splits = { fresh: [], test: [], validation: [], train: [] };
  const dropped = {}, reservedTexts = new Set(rows.filter(r => r.split === 'fresh').map(r => `${r.task}|${normalize(finalCompletion(r).input.at(-1).content)}`));
  for (const row of rows) {
    if (splitFamilies.has(row.family) && splitFamilies.get(row.family) !== row.split) throw new Error('Family crosses splits: ' + row.family);
    splitFamilies.set(row.family, row.split);
  }
  for (const split of Object.keys(splits)) for (const row of rows.filter(r => r.split === split)) {
    const { input, target } = finalCompletion(row);
    if (row.task.endsWith('commands') && split === 'train' && reservedTexts.has(`${row.task}|${normalize(input.at(-1).content)}`)) continue;
    const key = row.task + '|' + JSON.stringify(input);
    if (seen.has(key)) {
      if (seen.get(key) !== target) throw new Error('Conflicting identical prompt targets: ' + key.slice(-120));
      dropped[split] = (dropped[split] || 0) + 1; continue;
    }
    seen.set(key, target); splits[split].push(row);
  }
  return { splits, dropped };
}
if (require.main === module) {
  const output = process.argv[2] || 'hf/game-training-v2';
  if (fs.existsSync(path.join(output, 'manifest.json'))) throw new Error('Versioned dataset already exists; choose a new directory');
  const { splits, dropped } = prepare([...commandRows(), ...opponentRows(), ...puzzleRows()]);
  const manifest = { version: VERSION, createdAt: new Date().toISOString(), dropped, splits: {}, sourceHashes: {} };
  for (const file of ['scripts/training-contract.cjs', 'scripts/gen-game-training-v2.cjs', 'scripts/prepare-game-training-v2.cjs',
    'scripts/command-prompt.cjs', 'scripts/opponent-prompt.cjs', 'scripts/preview-game.cjs', 'games/shared/tools.js',
    'games/shared/commands.js', 'games/tanks/match.js', 'games/machine/physics.js']) manifest.sourceHashes[file] = sha(fs.readFileSync(file));
  for (const [split, rows] of Object.entries(splits)) {
    manifest.splits[split] = { rows: rows.length, tasks: {}, families: [...new Set(rows.map(r => r.family))] };
    for (const row of rows) manifest.splits[split].tasks[row.task] = (manifest.splits[split].tasks[row.task] || 0) + 1;
    const all = rows.map(r => JSON.stringify(r)).join('\n') + '\n';
    fs.mkdirSync(output, { recursive: true }); fs.writeFileSync(path.join(output, split + '.jsonl'), all);
    manifest.splits[split].sha256 = sha(all);
    const commands = rows.filter(r => r.task.endsWith('commands'));
    const text = commands.map(r => JSON.stringify(r)).join('\n') + '\n';
    const dir = path.join(output, 'commands'); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, split + '.jsonl'), text);
    if (split === 'validation') fs.writeFileSync(path.join(dir, 'valid.jsonl'), text);
  }
  fs.writeFileSync(path.join(output, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  console.log(JSON.stringify({ version: VERSION, output, dropped, splits: Object.fromEntries(Object.entries(manifest.splits).map(([k,v]) => [k,{ rows:v.rows,tasks:v.tasks }])) }, null, 2));
}
module.exports = { prepare };
