// TWILL's turn, one bounded slice per call. The display calls this while the board says TWILL is thinking.
const game = require(Runtime.getFunctions()['game'].path);
exports.handler = async (context, event, callback) => {
  const started = Date.now(), res = new Twilio.Response();
  res.appendHeader('Content-Type', 'application/json');
  try { res.setBody(await game.twillStep(game.createSync({ accountSid: context.ACCOUNT_SID, authToken: context.AUTH_TOKEN, serviceSid: context.SYNC_SERVICE_SID }), { started })); }
  catch (error) { console.error(error); res.setStatusCode(500); res.setBody({ error: error.message.slice(0, 200) }); }
  return callback(null, res);
};
