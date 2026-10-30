// One designer try for the next Incredible Machine level, called by the display while the board says designing.
const game = require(Runtime.getFunctions()['game'].path);
exports.handler = async (context, event, callback) => {
  const started = Date.now(), res = new Twilio.Response();
  res.appendHeader('Content-Type', 'application/json');
  try { res.setBody(await game.designStep(game.createSync({ accountSid: context.ACCOUNT_SID, authToken: context.AUTH_TOKEN, serviceSid: context.SYNC_SERVICE_SID }), { started })); }
  catch (error) { console.error(error); res.setStatusCode(500); res.setBody({ error: error.message.slice(0, 200) }); }
  return callback(null, res);
};
