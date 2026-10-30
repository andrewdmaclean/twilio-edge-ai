const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { buildReport, misses } = require('../scripts/eval-report.cjs');
const { createReviewQueue } = require('../scripts/review-queue.cjs');

test('review queue saves only the remembered last command, once, never for auto-training', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'flags-')), 'flags.jsonl');
  const queue = createReviewQueue({ file, now: () => new Date('2026-10-29T12:00:00Z') });
  assert.equal(queue.flag('room-a'), null);
  queue.remember('room-a', { game: 'tanks', text: 'scoot left a bit', call: { name: 'move', arguments: { direction: 'left', distance: 20 } } });
  const entry = queue.flag('room-a', '  I meant a tiny bit  ');
  assert.equal(entry.note, 'I meant a tiny bit');
  assert.deepEqual(entry.review, { status: 'unreviewed', autoTrain: false });
  assert.equal(queue.flag('room-a'), null, 'one flag per command');
  assert.equal(queue.flag('room-b'), null, 'rooms are separate');
  assert.deepEqual(queue.list().map(f => f.text), ['scoot left a bit']);
});

test('model report summarises saved command benchmarks and marks missing ones', () => {
  const report = buildReport(), commands = report.sections.find(s => s.id === 'commands');
  const v3 = commands.models.find(m => m.label === 'Command adapter v3');
  if (v3.status === 'not run yet') return; // benchmark files are local (hf/ and docs/ may be absent in CI)
  assert.equal(v3.splits.fresh.count + v3.splits.blind.count, 154);
  const out = misses('commands', 'Command adapter v3');
  assert.equal(out.total, 154 - v3.splits.fresh.correct - v3.splits.blind.correct);
  assert.ok(out.rows.every(r => typeof r.said === 'string' && r.expected));
  assert.equal(misses('commands', 'No such model'), null);
});
