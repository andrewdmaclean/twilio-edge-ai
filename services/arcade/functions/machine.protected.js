// Incoming call for The Incredible Machine (Twilio-signed webhook): listen for a spoken move.
const game = require(Runtime.getFunctions()['game'].path);
exports.handler = (context, event, callback) => {
  const twiml = new Twilio.twiml.VoiceResponse();
  const gather = twiml.gather({ input: 'speech', action: '/move-machine', method: 'POST', speechTimeout: 'auto', timeout: 20, hints: game.HINTS.machine, language: 'en-US' });
  gather.say(game.GREETING.machine);
  twiml.redirect({ method: 'POST' }, '/machine');
  return callback(null, twiml);
};
