// Model warm-up, one step per call (?phase=status|step), driven by the display.
const game = require(Runtime.getFunctions()['game'].path);
exports.handler = async (context, event, callback) => {
  const res = new Twilio.Response();
  res.appendHeader('Content-Type', 'application/json');
  try {
    if (event.phase === 'step') {
      const sync = game.createSync({ accountSid: context.ACCOUNT_SID, authToken: context.AUTH_TOKEN, serviceSid: context.SYNC_SERVICE_SID });
      res.setBody(await game.warmStep(sync, { domain: context.DOMAIN_NAME, authToken: context.AUTH_TOKEN, loaderPath: Runtime.getFunctions()['loader'].path, manifestPath: Runtime.getAssets()['/manifest.json'].path }));
    } else res.setBody(game.status());
  } catch (error) { console.error(error); res.setStatusCode(500); res.setBody({ error: error.message.slice(0, 300) }); }
  return callback(null, res);
};
