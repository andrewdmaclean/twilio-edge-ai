// Sync access token for the big-screen display (read the board, receive turn timelines).
const game = require(Runtime.getFunctions()['game'].path);
exports.handler = async (context, event, callback) => {
  const res = new Twilio.Response();
  res.appendHeader('Content-Type', 'application/json');
  res.setBody({ token: game.syncToken({ accountSid: context.ACCOUNT_SID, apiKey: context.API_KEY, apiSecret: context.API_SECRET, serviceSid: context.SYNC_SERVICE_SID, identity: 'display-' + Math.random().toString(36).slice(2, 10) }) });
  return callback(null, res);
};
