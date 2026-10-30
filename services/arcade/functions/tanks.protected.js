// Incoming call for Tiny Tanks (Twilio-signed webhook): listen for a spoken move.
const game = require(Runtime.getFunctions()['game'].path);
exports.handler = (context, event, callback) => {
  const twiml = new Twilio.twiml.VoiceResponse();
  const gather = twiml.gather({ input: 'speech', action: '/move-tanks', method: 'POST', speechTimeout: 'auto', timeout: 20, hints: game.HINTS.tanks, language: 'en-US' });
  gather.say(game.GREETING.tanks);
  twiml.redirect({ method: 'POST' }, '/tanks');
  return callback(null, twiml);
};
