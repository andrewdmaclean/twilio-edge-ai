// "That's not what I meant": the player flags the last command; we save what the model saw and did for a person
// to review. Nothing here is ever added to training automatically. The file lives under hf/ (git-ignored).
const fs = require('node:fs');
const path = require('node:path');
const DEFAULT_FILE = path.resolve(__dirname, '../hf/review/player-flags.jsonl');

function createReviewQueue({ file = DEFAULT_FILE, now = () => new Date() } = {}) {
  const last = new Map();
  return {
    file,
    remember(session, turn) { last.set(session, { ...structuredClone(turn), at: now().toISOString() }); },
    last(session) { return last.get(session) ?? null; },
    flag(session, note = '') {
      const turn = last.get(session);
      if (!turn) return null;
      const entry = { version: 'player-flag-v1', flaggedAt: now().toISOString(), session, note: String(note).trim().slice(0, 300),
        review: { status: 'unreviewed', autoTrain: false }, ...turn };
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.appendFileSync(file, JSON.stringify(entry) + '\n');
      last.delete(session); // one flag per command
      return entry;
    },
    list() {
      if (!fs.existsSync(file)) return [];
      return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line));
    },
  };
}
module.exports = { createReviewQueue, DEFAULT_FILE };
