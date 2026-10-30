// The number's front door (Twilio-signed webhook): press 1 for Tiny Tanks or 2 for The Incredible Machine, and the
// call moves to that game's own endpoint.
exports.handler = (context, event, callback) => {
  const twiml = new Twilio.twiml.VoiceResponse(), games = { 1: '/tanks', 2: '/machine' };
  if (games[event.Digits]) { twiml.redirect({ method: 'POST' }, games[event.Digits]); return callback(null, twiml); }
  const gather = twiml.gather({ input: 'dtmf', numDigits: 1, action: '/arcade', method: 'POST', timeout: 10 });
  gather.say('Welcome to the Phone Arcade! Press 1 for Tiny Tanks, or 2 for The Incredible Machine.');
  twiml.redirect({ method: 'POST' }, '/arcade');
  return callback(null, twiml);
};
