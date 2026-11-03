// TypeSafe-compatible decisions, answered by the decision model in this Function. Authorization: Bearer <API_TOKEN>.
// { state, questions? }: without questions, the live setup's. Only while a decision model is live (picked in the playground).
const llm = require(Runtime.getFunctions()['llm'].path);
exports.handler = async (context, event, callback) => {
  if (!llm.apiAllowed(context, event)) return callback(null, llm.json({ error: { message: 'Missing or wrong API key (Authorization: Bearer ...).', type: 'invalid_api_key', code: 'invalid_api_key' } }, 401));
  try {
    const r = await llm.appFor(context).systemone(event, llm.envFor(context));
    return callback(null, llm.json(r.body, r.status, r.headers));
  } catch (error) {
    console.error(error);
    return callback(null, llm.json({ error: { message: String(error.message).slice(0, 200), type: 'server_error', code: 'server_error' } }, 500));
  }
};
