// Runtime compatibility probe. Guarded by a random key supplied as an environment variable.
let loaded;
exports.handler = async function handler(context, event) {
  const response = new Twilio.Response();
  response.appendHeader('Content-Type', 'application/json');
  if (!context.PROBE_KEY || event.key !== context.PROBE_KEY) {
    response.setStatusCode(403);
    response.setBody({ error: 'forbidden' });
    return response;
  }
  const start = Date.now();
  const logs = [];
  try {
    const functions = Runtime.getFunctions();
    const helper = functions.runtime || functions['/runtime'];
    if (!helper) throw new Error('Runtime helper missing: ' + Object.keys(functions).join(','));
    const { loadRuntime } = require(helper.path);
    const { getLlama } = await loadRuntime();
    const cold = !loaded;
    loaded ||= getLlama({ gpu: false, build: 'never', skipDownload: true,
      maxThreads: 1, ramPadding: 0, progressLogs: false,
      logger: (level, message) => { logs.push(String(message).slice(-300)); if (logs.length > 12) logs.shift(); } });
    const llama = await loaded;
    response.setBody({ ok: true, cold, runtime: 'node-llama-cpp 3.22.2',
      arch: process.arch, node: process.version, gpu: llama.gpu,
      glibc: process.report.getReport().header.glibcVersionRuntime,
      elapsedMs: Date.now() - start, rssBytes: process.memoryUsage().rss });
  } catch (error) {
    loaded = undefined;
    response.setStatusCode(500);
    response.setBody({ ok: false, error: String(error.stack).slice(0, 1500), logs, elapsedMs: Date.now() - start });
  }
  return response;
};
