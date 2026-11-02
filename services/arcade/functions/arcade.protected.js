// The number's front door (Twilio-signed webhook): press 1 for Tiny Tanks or 2 for The Incredible Machine. The
// choice goes to Sync so any open arcade screen opens that game's page, then the call moves to the game's endpoint.
const arcade = require(Runtime.getFunctions()['game'].path);
exports.handler = async (context, event, callback) => {
  const twiml = new Twilio.twiml.VoiceResponse(), games = { 1: 'tanks', 2: 'machine' }, picked = games[event.Digits];
  if (picked) {
    try { await arcade.choose(arcade.createSync({ accountSid: context.ACCOUNT_SID, authToken: context.AUTH_TOKEN, serviceSid: context.SYNC_SERVICE_SID }), picked); }
    catch (error) { console.error(error); } // the call still works if the screen misses it
    twiml.redirect({ method: 'POST' }, '/' + picked);
    return callback(null, twiml);
  }
  const gather = twiml.gather({ input: 'dtmf', numDigits: 1, action: '/arcade', method: 'POST', timeout: 10 });
  gather.say('Welcome to the Phone Arcade! Press 1 for Tiny Tanks, or 2 for The Incredible Machine.');
  twiml.redirect({ method: 'POST' }, '/arcade');
  return callback(null, twiml);
};
