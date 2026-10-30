// Incoming call (Twilio-signed webhook): listen for a spoken move. Speech becomes text and takes the same path as SMS.
const HINTS = 'fire, angle, power, degrees, move, left, right, pixels, new match';
exports.handler = (context, event, callback) => {
  const twiml = new Twilio.twiml.VoiceResponse();
  const gather = twiml.gather({ input: 'speech', action: '/voice-move', method: 'POST', speechTimeout: 'auto', timeout: 20, hints: HINTS, language: 'en-US' });
  gather.say('Tiny Tanks! Watch the big screen and say a move, like fire at 45 degrees, power 70, or move left 20.');
  twiml.redirect({ method: 'POST' }, '/voice');
  return callback(null, twiml);
};
