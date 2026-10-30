// Tiny Tanks: its own board, events, words and opponent (TWILL, the rule-based bot), on the shared model.
const { createGame } = require('./core.cjs');
const { twill } = require('../../../games/tanks/twill');

const game = createGame({ game: 'tanks', doc: 'tanks-main', events: 'tanks-events', opponent: twill, won: (before, after) => after.winner === 'you' });
// Speech-recognition hints (Twilio <Gather hints>) and what the phone says.
const HINTS = 'fire, angle, power, degrees, move, left, right, pixels, new match';
const GREETING = 'Tiny Tanks! Watch the Tiny Tanks screen and say a move, like fire at 45 degrees, power 70, or move left 20.';
const LINES = { fire: 'Shot away! Watch the screen.', adjust_shot: 'Shot away! Watch the screen.', repeat_shot: 'Same again! Watch the screen.',
  move: 'On the move! Watch the screen.', reverse_move: 'Going back! Watch the screen.', new_match: 'New match. Your turn!' };
const spokenLine = r => r.reply || LINES[r.call?.name] || 'Done. Watch the screen.';
module.exports = { ...game, HINTS, GREETING, spokenLine };
