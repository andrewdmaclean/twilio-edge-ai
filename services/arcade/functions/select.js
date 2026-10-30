// The big screen switched games (?game=tanks|machine); calls now control that game.
const game = require(Runtime.getFunctions()['game'].path);
exports.handler = async (context, event, callback) => {
  const res = new Twilio.Response();
  res.appendHeader('Content-Type', 'application/json');
  try { res.setBody(await game.selectGame(game.createSync({ accountSid: context.ACCOUNT_SID, authToken: context.AUTH_TOKEN, serviceSid: context.SYNC_SERVICE_SID }), String(event.game || ''))); }
  catch (error) { console.error(error); res.setStatusCode(500); res.setBody({ error: error.message.slice(0, 200) }); }
  return callback(null, res);
};
