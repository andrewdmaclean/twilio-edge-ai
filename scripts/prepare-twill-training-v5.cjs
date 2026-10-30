// Versioned TWILL dataset. Training rows are capped per teacher situation so dodges/openings don't dominate;
// validation and test keep every row from their own match families.
const fs = require('node:fs'), path = require('node:path'), { createHash } = require('node:crypto');
const { twillRows, VERSION } = require('./gen-twill-training-v5.cjs');
const { finalCompletion } = require('./training-contract.cjs');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const CAPS = { dodge: 450, selfMoved: 300, opening: 300, repeat: 250, targetMoved: 220 };
function prepare(rows) {
  const families = new Map(), seen = new Set(), splits = { train: [], validation: [], test: [] }, counts = {};
  for (const r of rows) {
    if (families.has(r.family) && families.get(r.family) !== r.split) throw Error('Family crosses splits: ' + r.family);
    families.set(r.family, r.split);
    const key = JSON.stringify(finalCompletion(r).input);
    if (seen.has(key)) continue;
    seen.add(key);
    if (r.split === 'train') {
      counts[r.category] = (counts[r.category] || 0) + 1;
      if (counts[r.category] > (CAPS[r.category] ?? Infinity)) continue;
    }
    splits[r.split].push(r);
  }
  return splits;
}
async function main() {
  const out = process.argv[2] || 'hf/twill-training-v5';
  if (fs.existsSync(out)) throw Error('Choose a new dataset directory');
  const splits = prepare(await twillRows(1000));
  const manifest = { version: VERSION, createdAt: new Date().toISOString(), caps: CAPS, splits: {}, sourceHashes: {} };
  fs.mkdirSync(path.join(out, 'twill'), { recursive: true });
  for (const [split, rows] of Object.entries(splits)) {
    const bytes = rows.map(r => JSON.stringify(r)).join('\n') + '\n';
    fs.writeFileSync(path.join(out, split + '.jsonl'), bytes);
    fs.writeFileSync(path.join(out, 'twill', (split === 'validation' ? 'valid' : split) + '.jsonl'), bytes);
    const coverage = {};
    for (const r of rows) coverage[r.category] = (coverage[r.category] || 0) + 1;
    manifest.splits[split] = { rows: rows.length, sha256: sha(bytes), families: new Set(rows.map(r => r.family)).size, coverage,
      actions: { fire: rows.filter(r => r.gold.name === 'fire').length, move: rows.filter(r => r.gold.name === 'move').length } };
  }
  for (const file of ['scripts/gen-twill-training-v5.cjs', 'scripts/prepare-twill-training-v5.cjs', 'scripts/seeded-random.cjs', 'scripts/opponent-prompt.cjs',
    'scripts/play-turn.cjs', 'games/tanks/match.js']) manifest.sourceHashes[file] = sha(fs.readFileSync(file));
  fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  console.log(JSON.stringify(manifest.splits, null, 2));
}
if (require.main === module) main().catch(e => { console.error(e); process.exitCode = 1; });
module.exports = { prepare };
