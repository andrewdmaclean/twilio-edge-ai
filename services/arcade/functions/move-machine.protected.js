// A spoken Incredible Machine move (SpeechResult from <Gather>): run it, say a short line back, listen again.
const game = require(Runtime.getFunctions()['game'].path);
exports.handler = async (context, event, callback) => {
  const twiml = new Twilio.twiml.VoiceResponse(), text = String(event.SpeechResult || '').trim().slice(0, 300);
  let line;
  try {
    const sync = game.createSync({ accountSid: context.ACCOUNT_SID, authToken: context.AUTH_TOKEN, serviceSid: context.SYNC_SERVICE_SID });
    line = text ? game.spokenLine(await game.playerMove(sync, text, 'machine')) : 'I did not catch that. Say your move again.';
  } catch (error) { console.error(error); line = 'Your move could not be run. Please try again.'; }
  const gather = twiml.gather({ input: 'speech', action: '/move-machine', method: 'POST', speechTimeout: 'auto', timeout: 30, hints: game.HINTS.machine, language: 'en-US' });
  gather.say(line.slice(0, 300));
  twiml.say('Still there? Call back any time to keep playing.');
  return callback(null, twiml);
};
