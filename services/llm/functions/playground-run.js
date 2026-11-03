// A turn typed in the playground (playground key required): the live setup, or the page's unsaved edits (`setup`).
// While cold, runs one warm-up step and says so; an edited prompt may take a request or two to read ('reading').
const llm = require(Runtime.getFunctions()['llm'].path);
exports.handler = async (context, event, callback) => {
  if (!llm.playgroundAllowed(context, event)) return callback(null, llm.json({ error: 'Wrong or missing playground key.' }, 401));
  const app = llm.appFor(context), text = String(event.text || '').trim().slice(0, 300);
  if (!text) return callback(null, llm.json({ error: 'Type a message first.' }, 400));
  try {
    const draft = typeof event.setup === 'string' ? JSON.parse(event.setup) : event.setup || null;
    const r = await app.runTurn({ source: 'playground', input: text, draft });
    if (r.status === 'invalid') return callback(null, llm.json({ error: r.error }, 400));
    if (r.status === 'warming') return callback(null, llm.json({ ...(await app.warmStep(llm.envFor(context))), status: 'warming' }));
    return callback(null, llm.json(r));
  } catch (error) { console.error(error); return callback(null, llm.json({ error: String(error.message).slice(0, 200) }, 500)); }
};
