// Read-only summaries of saved evaluation reports for the local "Model report" page. Runs no models.
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const read = file => { try { return JSON.parse(fs.readFileSync(path.join(root, file), 'utf8')); } catch { return null; } };
const pct = (n, d) => (d ? Math.round(1000 * n / d) / 10 : null);
const selectedEpoch = file => read(file)?.selected?.epoch ?? null;

function commandStats(report, split) {
  const rows = report.rows.filter(r => r.split === split && r.task.endsWith('commands'));
  const ok = rows.filter(r => r.metrics?.semantic).length;
  return { count: rows.length, correct: ok, percent: pct(ok, rows.length),
    wrongActions: rows.filter(r => r.metrics?.falseExecution || (r.metrics?.expectedApplied && r.metrics?.executed && !r.metrics?.gameOutcomeEqual)).length };
}
function commandMisses(report) {
  return report.rows.filter(r => !r.metrics?.semantic).map(r => ({ split: r.split, game: r.task.split('-')[0], said: r.input, expected: r.gold, got: r.call }));
}
function twillStats(report) {
  const rows = report.rows.filter(r => r.task.startsWith('opponent')), n = k => rows.filter(r => r.metrics?.[k] === true).length;
  const dodgeTurns = rows.filter(r => r.gold.name === 'move');
  return { count: rows.length, fires: rows.filter(r => r.plan?.name === 'fire').length, moves: rows.filter(r => r.plan?.name === 'move').length,
    dodgedWhenHit: dodgeTurns.filter(r => r.plan?.name === 'move').length, hitTurns: dodgeTurns.length,
    correctedRightWay: n('correctDirection'), corrections: n('correctionApplicable'), linesMatchAction: n('replyConsistent'), errors: rows.filter(r => r.error).length };
}
function twillMisses(report) {
  return report.rows.filter(r => r.task.startsWith('opponent') && (!r.metrics?.actionTypeMatchesTeacher || !r.metrics?.replyConsistent))
    .map(r => ({ split: r.split, expected: r.gold, got: r.plan ?? r.raw }));
}
function designerStats(report) {
  return { ...report.summary, percentAccepted: pct(report.summary.validAndFits, report.summary.designs) };
}
function designerMisses(report) {
  return report.rows.flatMap(r => r.samples.filter(s => !s.accepted).map(s => ({ request: r.request, design: s.raw, reason: s.reason || (s.fits ? null : 'does not match the request') })));
}

// Each section lists the models to compare; missing files show as "not run yet".
function sections() {
  const twillEpoch = selectedEpoch('hf/twill-training-v5/checkpoint-selection.json');
  return [
    { id: 'commands', title: 'Player commands', subtitle: 'Reserved commands never used in training or model selection: 54 original + 100 newer.',
      kind: 'commands', splits: ['fresh', 'blind'], models: [
        { label: 'Base Granite', file: 'docs/benchmarks/game-training-v3-base-reserved.json' },
        { label: 'Command adapter v2', file: 'docs/benchmarks/game-training-v3-old-adapter-reserved.json' },
        { label: 'Command adapter v3', file: 'docs/benchmarks/game-training-v3-selected-adapter-reserved.json' }] },
    { id: 'twill', title: 'TWILL — single turns', subtitle: 'Held-out validation turns with the notebook prompt.', kind: 'twill', models: [
        { label: 'Base Granite', file: 'docs/benchmarks/twill-training-v5-base-validation-metal.json' },
        { label: twillEpoch ? `TWILL adapter (pass ${twillEpoch})` : 'TWILL adapter', file: twillEpoch ? `docs/benchmarks/twill-training-v5-epoch-${twillEpoch}-validation-metal.json` : null }] },
    { id: 'matches', title: 'TWILL — full matches', subtitle: 'The same 20 matches against a scripted player.', kind: 'matches', models: [
        { label: 'Base Granite', file: 'docs/benchmarks/twill-v5-base-matches.json' },
        { label: 'TWILL adapter', file: 'docs/benchmarks/twill-v5-adapter-matches.json' }] },
    { id: 'designer', title: 'Puzzle designer', subtitle: 'Held-out test requests (layouts never seen in training), three designs each. Accepted = the simulator verifies it and it matches the request.', kind: 'designer', models: [
        { label: 'Base Granite', file: 'docs/benchmarks/designer-v5-base-test.json' },
        { label: 'Designer adapter', file: 'docs/benchmarks/designer-v5-adapter-test.json' }] },
  ];
}
function summarize(section, model) {
  const report = model.file && read(model.file);
  if (!report) return { label: model.label, file: model.file, status: 'not run yet' };
  const base = { label: model.label, file: model.file, status: report.interrupted ? 'interrupted' : 'done', createdAt: report.createdAt,
    adapter: report.model?.adapter?.path ? path.basename(report.model.adapter.path) : 'none' };
  if (section.kind === 'commands') return { ...base, splits: Object.fromEntries(section.splits.map(s => [s, commandStats(report, s)])) };
  if (section.kind === 'twill') return { ...base, stats: twillStats(report) };
  if (section.kind === 'matches') return { ...base, stats: report.summary };
  return { ...base, stats: designerStats(report) };
}
function buildReport() {
  return { generatedAt: new Date().toISOString(), sections: sections().map(s => ({ ...s, models: s.models.map(m => summarize(s, m)) })) };
}
function misses(sectionId, label, limit = 200) {
  const section = sections().find(s => s.id === sectionId), model = section?.models.find(m => m.label === label);
  const report = model?.file && read(model.file);
  if (!report) return null;
  const list = section.kind === 'commands' ? commandMisses(report) : section.kind === 'twill' ? twillMisses(report) : section.kind === 'designer' ? designerMisses(report) : [];
  return { section: sectionId, label, total: list.length, rows: list.slice(0, limit) };
}
module.exports = { buildReport, misses, sections };
