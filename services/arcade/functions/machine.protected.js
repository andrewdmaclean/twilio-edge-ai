// The Incredible Machine call (Twilio-signed webhook, reached from /arcade): greet and listen for a spoken move.
const { machine } = require(Runtime.getFunctions()['game'].path);
exports.handler = (context, event, callback) => {
  const twiml = new Twilio.twiml.VoiceResponse();
  const gather = twiml.gather({ input: 'speech', action: '/move-machine', method: 'POST', speechTimeout: 'auto', timeout: 20, hints: machine.HINTS, language: 'en-US' });
  gather.say(machine.GREETING);
  twiml.redirect({ method: 'POST' }, '/machine');
  return callback(null, twiml);
};
