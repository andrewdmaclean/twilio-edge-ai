// A spoken move (SpeechResult from <Gather>): run it like an SMS, say a short line back, then listen again.
const game = require(Runtime.getFunctions()['game'].path);
const HINTS = 'fire, angle, power, degrees, move, left, right, pixels, new match';
exports.handler = async (context, event, callback) => {
  const twiml = new Twilio.twiml.VoiceResponse(), text = String(event.SpeechResult || '').trim().slice(0, 300);
  let line;
  try {
    if (!text) line = 'I did not catch that. Say a move, like fire at 45 degrees, power 70.';
    else {
      const sync = game.createSync({ accountSid: context.ACCOUNT_SID, authToken: context.AUTH_TOKEN, serviceSid: context.SYNC_SERVICE_SID });
      const r = await game.playerMove(sync, text);
      line = r.reply || (r.call?.name === 'move' ? 'On the move! Watch the screen.' : r.call?.name === 'new_match' ? 'New match. Your turn!' : 'Shot away! Watch the screen.');
    }
  } catch (error) { console.error(error); line = 'Your move could not be run. Please try again.'; }
  const gather = twiml.gather({ input: 'speech', action: '/voice-move', method: 'POST', speechTimeout: 'auto', timeout: 30, hints: HINTS, language: 'en-US' });
  gather.say(line.slice(0, 300));
  twiml.say('Still there? Call back any time to keep playing.');
  return callback(null, twiml);
};
