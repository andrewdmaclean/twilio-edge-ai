// Sync access token for the playground's live inspector (playground key required: the turn log holds messages).
const llm = require(Runtime.getFunctions()['llm'].path);
exports.handler = (context, event, callback) => {
  if (!llm.playgroundAllowed(context, event)) return callback(null, llm.json({ error: 'Wrong or missing playground key.' }, 401));
  return callback(null, llm.json({ token: llm.syncToken({ accountSid: context.ACCOUNT_SID, apiKey: context.API_KEY, apiSecret: context.API_SECRET, serviceSid: context.SYNC_SERVICE_SID, identity: 'playground' }) }));
};
