// Tiny Tanks call (Twilio-signed webhook, reached from /arcade): greet and listen for a spoken move.
const { tanks } = require(Runtime.getFunctions()['game'].path);
exports.handler = (context, event, callback) => {
  const twiml = new Twilio.twiml.VoiceResponse();
  const gather = twiml.gather({ input: 'speech', action: '/move-tanks', method: 'POST', speechTimeout: 'auto', timeout: 20, hints: tanks.HINTS, language: 'en-US' });
  gather.say(tanks.GREETING);
  twiml.redirect({ method: 'POST' }, '/tanks');
  return callback(null, twiml);
};
