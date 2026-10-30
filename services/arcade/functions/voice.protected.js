// Incoming call (Twilio-signed webhook): listen for a spoken move for the game the big screen shows.
const game = require(Runtime.getFunctions()['game'].path);
exports.handler = async (context, event, callback) => {
  const sync = game.createSync({ accountSid: context.ACCOUNT_SID, authToken: context.AUTH_TOKEN, serviceSid: context.SYNC_SERVICE_SID });
  const current = await game.currentGame(sync).catch(() => 'tanks');
  const twiml = new Twilio.twiml.VoiceResponse();
  const gather = twiml.gather({ input: 'speech', action: '/voice-move', method: 'POST', speechTimeout: 'auto', timeout: 20, hints: game.HINTS[current], language: 'en-US' });
  gather.say(current === 'tanks' ? 'Tiny Tanks! Watch the big screen and say a move, like fire at 45 degrees, power 70, or move left 20.'
    : 'The Incredible Machine! Watch the big screen and say a move, like put the ramp below the ball, then say run the machine.');
  twiml.redirect({ method: 'POST' }, '/voice');
  return callback(null, twiml);
};
