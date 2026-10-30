// A spoken move (SpeechResult from <Gather>): run it for the current game, say a short line back, listen again.
const game = require(Runtime.getFunctions()['game'].path);
const LINES = { fire: 'Shot away! Watch the screen.', move: 'On the move! Watch the screen.', new_match: 'New match. Your turn!',
  place: 'Placed. Say run the machine when you are ready.', adjust: 'Adjusted.', remove: 'Removed.', run: 'Here goes!' };
exports.handler = async (context, event, callback) => {
  const twiml = new Twilio.twiml.VoiceResponse(), text = String(event.SpeechResult || '').trim().slice(0, 300);
  let line, current = 'tanks';
  try {
    const sync = game.createSync({ accountSid: context.ACCOUNT_SID, authToken: context.AUTH_TOKEN, serviceSid: context.SYNC_SERVICE_SID });
    if (!text) line = 'I did not catch that. Say your move again.';
    else {
      const r = await game.playerMove(sync, text);
      current = r.game;
      line = r.reply || (r.won ? 'You solved it! The LLM is designing your next level.' : LINES[r.call?.name] || 'Done. Watch the screen.');
    }
  } catch (error) { console.error(error); line = 'Your move could not be run. Please try again.'; }
  const gather = twiml.gather({ input: 'speech', action: '/voice-move', method: 'POST', speechTimeout: 'auto', timeout: 30, hints: game.HINTS[current], language: 'en-US' });
  gather.say(line.slice(0, 300));
  twiml.say('Still there? Call back any time to keep playing.');
  return callback(null, twiml);
};
