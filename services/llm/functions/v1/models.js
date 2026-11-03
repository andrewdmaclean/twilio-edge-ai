// OpenAI-compatible model list (some clients ask before their first request).
const llm = require(Runtime.getFunctions()['llm'].path);
exports.handler = (context, event, callback) => {
  if (!llm.apiAllowed(context, event)) return callback(null, llm.json({ error: { message: 'Missing or wrong API key.', type: 'invalid_api_key', code: 'invalid_api_key' } }, 401));
  return callback(null, llm.json(llm.appFor(context).models()));
};
