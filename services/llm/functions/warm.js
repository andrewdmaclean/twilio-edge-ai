// Model status (public: ready or warming), or one warm-up step (playground key required).
const llm = require(Runtime.getFunctions()['llm'].path);
exports.handler = async (context, event, callback) => {
  const app = llm.appFor(context);
  try {
    if (event.phase !== 'step') return callback(null, llm.json({ ...app.status(), ready: await app.ready() }));
    if (!llm.playgroundAllowed(context, event)) return callback(null, llm.json({ error: 'Wrong or missing playground key.' }, 401));
    return callback(null, llm.json(await app.warmStep(llm.envFor(context))));
  } catch (error) { console.error(error); return callback(null, llm.json({ error: String(error.message).slice(0, 300) }, 500)); }
};
