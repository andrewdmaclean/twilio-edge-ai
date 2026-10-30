// Needle 3 via the official native engine (libneedle), called through koffi.
// The cactus-needle npm package's WASM engine scored 21/32 on Needle's own productivity suite against
// 29/32 for this engine, at ~7x the latency, so we bind the C API the Python package uses instead.
// Kept free of Twilio globals so the bench scripts can use it directly.
const koffi = require('koffi');

const BUFFER_SIZE = 65536;

let lib; // one engine per process; it holds a single loaded model and toolset at a time
let api;

function bind(libPath) {
  if (lib) return api;
  lib = koffi.load(libPath);
  api = {
    load: lib.func('int needle_load(const uint8_t *data, uint64_t len)'),
    init: lib.func('int needle_init(const char *system, const char *tools_json, const char *tool_index_path)'),
    complete: lib.func('int needle_complete(const char *text, const float *audio, int audio_len, int max_new_tokens, _Out_ uint8_t *out, int out_len)'),
    reset: lib.func('void needle_reset()'),
    lastError: lib.func('const char *needle_last_error()'),
  };
  return api;
}

// Same date fact the Python package prefixes, so relative dates resolve the same way.
function withDateFact(system = '') {
  if (/\bdate\s*:/i.test(system)) return system;
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const day = d.toLocaleDateString('en-US', { weekday: 'short' });
  const fact = `date: ${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${day} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return system.trim() ? `${fact}; ${system}` : fact;
}

// tools: [{ name, description, parameters, triggers? }] (the engine's raw schema format).
function create({ libPath, modelBytes, tools, system = '', onProgress = () => {} }) {
  const a = bind(libPath);
  onProgress('libraryBound');
  if (a.load(modelBytes, modelBytes.length) < 0) throw new Error(`needle_load failed: ${a.lastError()}`);
  onProgress('weightsLoaded');
  if (a.init(withDateFact(system), JSON.stringify(tools), null) < 0) throw new Error(`needle_init failed: ${a.lastError()}`);
  onProgress('toolsInitialized');
  const out = Buffer.alloc(BUFFER_SIZE);

  return {
    // Stateless: every SMS is an independent request.
    complete(text, maxNewTokens = 256) {
      a.reset();
      const rc = a.complete(text, null, 0, maxNewTokens, out, out.length);
      const raw = out.toString('utf8', 0, out.indexOf(0) === -1 ? out.length : out.indexOf(0));
      if (rc < 0) throw new Error(raw || `needle_complete failed (${rc}): ${a.lastError()}`);
      return JSON.parse(raw);
    },
  };
}

module.exports = { create, withDateFact };
