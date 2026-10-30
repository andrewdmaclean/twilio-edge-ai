// Incoming SMS (Twilio-signed webhook). The command adapter reads the text; the move shows on the big screen.
const game = require(Runtime.getFunctions()['game'].path);
exports.handler = async (context, event, callback) => {
  const sync = game.createSync({ accountSid: context.ACCOUNT_SID, authToken: context.AUTH_TOKEN, serviceSid: context.SYNC_SERVICE_SID });
  const twiml = new Twilio.twiml.MessagingResponse(), text = String(event.Body || '').trim().slice(0, 300);
  try {
    if (!text) twiml.message('Text a move, like "fire at 45 degrees, power 70" or "move left 20".');
    else { const r = await game.playerMove(sync, text, 'tanks'); if (r.reply) twiml.message(r.reply); }
  } catch (error) { console.error(error); twiml.message('Your move could not be run. Please try again.'); }
  return callback(null, twiml);
};
