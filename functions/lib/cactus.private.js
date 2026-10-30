// Cactus Engine native C API for local chat models.
// The model bundle is a directory of mapped weights and graph files.
const koffi = require('koffi');

const RESPONSE_BUFFER_SIZE = 65536;
let boundLibraryPath;
let api;
const models = new Map();

function bind(libPath) {
  if (api) {
    if (boundLibraryPath !== libPath) throw new Error('Cactus Engine is already bound to a different library');
    return api;
  }

  const lib = koffi.load(libPath);
  api = {
    init: lib.func('void *cactus_init(const char *model_path, const char *corpus_dir, bool cache_index)'),
    destroy: lib.func('void cactus_destroy(void *model)'),
    reset: lib.func('void cactus_reset(void *model)'),
    complete: lib.func('int cactus_complete(void *model, const char *messages_json, char *response_buffer, size_t buffer_size, const char *options_json, const char *tools_json, void *callback, void *user_data, const uint8_t *pcm_buffer, size_t pcm_buffer_size)'),
    lastError: lib.func('const char *cactus_get_last_error(void)'),
  };
  boundLibraryPath = libPath;
  return api;
}

function create({ libPath, modelPath, cacheIndex = false, defaults = {} }) {
  if (!libPath || !modelPath) throw new Error('Cactus Engine requires libPath and modelPath');
  const a = bind(libPath);
  let state = models.get(modelPath);
  if (!state) {
    const handle = a.init(modelPath, null, cacheIndex);
    if (!handle) throw new Error(`cactus_init failed: ${a.lastError() || 'unknown error'}`);
    state = { handle, refs: 0 };
    models.set(modelPath, state);
  }
  state.refs += 1;

  const out = Buffer.alloc(RESPONSE_BUFFER_SIZE);
  let destroyed = false;

  return {
    complete(messages, options = {}) {
      if (destroyed) throw new Error('Cactus model handle has been destroyed');
      if (!Array.isArray(messages)) throw new TypeError('messages must be an array of {role, content} objects');

      const generation = {
        max_tokens: 24,
        temperature: 0.3,
        top_p: 0.9,
        min_p: 0.1,
        repetition_penalty: 1.15,
        enable_thinking_if_supported: false,
        ...defaults,
        ...options,
        auto_handoff: false,
      };
      out.fill(0);
      const rc = a.complete(
        state.handle,
        JSON.stringify(messages),
        out,
        out.length,
        JSON.stringify(generation),
        null,
        null,
        null,
        null,
        0,
      );
      if (rc < 0) throw new Error(`cactus_complete failed (${rc}): ${a.lastError() || 'unknown error'}`);
      const end = out.indexOf(0);
      const raw = out.toString('utf8', 0, end < 0 ? out.length : end);
      try {
        return JSON.parse(raw);
      } catch (error) {
        throw new Error(`Cactus returned invalid JSON: ${error.message}; output=${raw.slice(0, 200)}`);
      }
    },

    reset() {
      if (!destroyed) a.reset(state.handle);
    },

    destroy() {
      if (destroyed) return;
      destroyed = true;
      state.refs -= 1;
      if (state.refs === 0) {
        a.destroy(state.handle);
        models.delete(modelPath);
      }
    },
  };
}

module.exports = { create };
