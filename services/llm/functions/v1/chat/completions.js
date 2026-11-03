// OpenAI-compatible chat completions, answered by the model in this Function. Authorization: Bearer <API_TOKEN>.
// No system message (and no response_format) = the live playground setup. Short replies; no streaming.
const llm = require(Runtime.getFunctions()['llm'].path);
exports.handler = async (context, event, callback) => {
  if (!llm.apiAllowed(context, event)) return callback(null, llm.json({ error: { message: 'Missing or wrong API key (Authorization: Bearer ...).', type: 'invalid_api_key', code: 'invalid_api_key' } }, 401));
  try {
    const r = await llm.appFor(context).chatCompletion(event, llm.envFor(context));
    return callback(null, llm.json(r.body, r.status, r.headers));
  } catch (error) {
    console.error(error);
    return callback(null, llm.json({ error: { message: String(error.message).slice(0, 200), type: 'server_error', code: 'server_error' } }, 500));
  }
};
