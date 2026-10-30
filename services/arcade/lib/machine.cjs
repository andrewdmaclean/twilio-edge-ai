// The Incredible Machine: its own board, events and words on the shared model. Solved levels move straight on to
// the next verified generator level (scripts/play-turn.cjs), so there is no opponent.
const { createGame } = require('./core.cjs');

const game = createGame({ game: 'machine', doc: 'machine-main', events: 'machine-events', won: (before, after) => after.level > before.level });
// Speech-recognition hints (Twilio <Gather hints>) and what the phone says.
const HINTS = 'ramp, fan, ball, bucket, trampoline, balloon, candle, scissors, place, put, above, below, left of, right of, move, remove, run the machine';
const GREETING = 'The Incredible Machine! Watch the Incredible Machine screen and say a move, like put the ramp below the ball, then say run the machine.';
const LINES = { place: 'Placed. Say run the machine when you are ready.', adjust: 'Adjusted.', remove: 'Removed.', undo: 'Undone.', run: 'Here goes!' };
// "...and run it" runs the machine too, so it gets the run line, not the placement line.
const spokenLine = r => r.reply || (r.won ? 'You solved it! Here comes the next level.'
  : r.call?.arguments?.then_run ? 'Here goes! Watch the screen.' : LINES[r.call?.name] || 'Done. Watch the screen.');
module.exports = { ...game, HINTS, GREETING, spokenLine };
