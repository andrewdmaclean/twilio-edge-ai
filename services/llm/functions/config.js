// The live setup (playground key required). { key } reads it; { key, action: 'save', setup } saves it to Sync.
// The API key (API_TOKEN) is never sent to the page: it stays in the deploy folder's .env and the Service's variables.
const llm = require(Runtime.getFunctions()['llm'].path);
exports.handler = async (context, event, callback) => {
  if (!llm.playgroundAllowed(context, event)) return callback(null, llm.json({ error: 'Wrong or missing playground key.' }, 401));
  const app = llm.appFor(context);
  try {
    const raw = typeof event.setup === 'string' ? JSON.parse(event.setup) : event.setup;
    const setup = event.action === 'save' ? await app.saveSetup(raw) : await app.getSetup();
    return callback(null, llm.json({ setup, presets: llm.PRESETS, limits: llm.LIMITS, models: app.catalog(), apiBase: `https://${context.DOMAIN_NAME}/v1`, phone: context.PHONE_NUMBER || null }));
  } catch (error) { return callback(null, llm.json({ error: String(error.message).slice(0, 300) }, 400)); }
};
