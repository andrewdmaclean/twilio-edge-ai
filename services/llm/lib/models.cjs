// The models twilio-llm can run, one at a time per container, picked in the playground. Pinned Hugging Face files
// (revision + sha256), all Apache-2.0. Granite ships with the first deploy (setup.sh); each other model is added on
// its own with `bash services/llm/model.sh add <id>`. In the Service a model is protected 20 MB pieces at
// /models/<id>/NN.bin. chunk: prompt tokens one warm-up request reads (Granite reads ~30 tokens/s on Twilio).
// args: extra llama-server flags for that model.
const MODELS = {
  'granite-4.0-350m': { name: 'Granite 4.0 350M', maker: 'IBM', params: '350M', quant: 'Q4_K_M', chunk: 150, args: [],
    repo: 'ibm-granite/granite-4.0-350m-GGUF', file: 'granite-4.0-350m-Q4_K_M.gguf', revision: 'b8208a86a58427e1739265318028eb5895b74bf2',
    sha256: '771c588a49607f274a2bba3185733607ebe6f74b996ab90e2d6bee0d98bcec52', bytes: 236985760 },
  // On Twilio ~1.3-1.5x slower than Granite (3.2-4.8 s turns), though even on a Mac: smaller warm-up chunks.
  'smollm2-360m': { name: 'SmolLM2 360M', maker: 'Hugging Face', params: '360M', quant: 'Q4_K_M', chunk: 100, args: [],
    repo: 'bartowski/SmolLM2-360M-Instruct-GGUF', file: 'SmolLM2-360M-Instruct-Q4_K_M.gguf', revision: '7be6f65f1db715fe5dc5a4634c0d459b4eed42ec',
    sha256: '2fa3f013dcdd7b99f9b237717fa0b12d75bbb89984cc1274be1471a465bac9c2', bytes: 270590880 },
  'smollm2-135m': { name: 'SmolLM2 135M', maker: 'Hugging Face', params: '135M', quant: 'Q4_K_M', chunk: 300, args: [],
    repo: 'bartowski/SmolLM2-135M-Instruct-GGUF', file: 'SmolLM2-135M-Instruct-Q4_K_M.gguf', revision: '09816acd5d99df7be770d85ea30822623dab342c',
    sha256: '2e8040ceae7815abe0dcb3540b9995eaa1fa0d2ca9e797d0a635ae4433c68c2d', bytes: 105454432 },
  // The biggest that answers well: as fast as Granite (Q4_0), ~110 MB bigger. Qwen3 0.6B (3-bit) and Qwen3.5 0.8B
  // (2-bit) were slower, bigger and worse at the superhero and lead tests. Granite 4.0 H (hybrid Mamba) is out too:
  // llama.cpp cannot reuse its cached prompt, so every message re-reads the whole setup.
  'qwen2.5-0.5b': { name: 'Qwen2.5 0.5B', maker: 'Qwen', params: '0.5B', quant: 'Q4_0', chunk: 100, args: [],
    repo: 'bartowski/Qwen2.5-0.5B-Instruct-GGUF', file: 'Qwen2.5-0.5B-Instruct-Q4_0.gguf', revision: '41ba88dbac95fed2528c92514c131d73eb5a174b',
    sha256: 'c8cd5f37dd1235fb010c45316d4ff8af875e1a4e0ff368b4bf6cacb9053d4919', bytes: 352972352 },
};
// A model downloads in parts of at most 5 pieces (100 MB, ~6 s on Twilio) so each part fits in one Function call.
const DEFAULT_MODEL = 'granite-4.0-350m', PIECE_BYTES = 20000000, PIECES_PER_LOAD = 5;
// Published paths of a model's pieces in the Service.
const piecePaths = id => Array.from({ length: Math.ceil(MODELS[id].bytes / PIECE_BYTES) }, (_, i) => `/models/${id}/${String(i).padStart(2, '0')}.bin`);
const loadParts = id => Math.ceil(piecePaths(id).length / PIECES_PER_LOAD);
// Warm-up chunks for a model: [[slot, tokens], ...] covering the longest setup (~800 tokens) plus a short message.
// A shorter setup is cached after its first chunks and the rest are skipped.
const warmPlan = id => Array.from({ length: Math.ceil(900 / MODELS[id].chunk) }, (_, i) => ['main', (i + 1) * MODELS[id].chunk]);
// What the playground shows for a model.
const describe = id => { const m = MODELS[id]; return { id, name: m.name, maker: m.maker, params: m.params, quant: m.quant, mb: Math.round(m.bytes / 1e6) }; };
module.exports = { MODELS, DEFAULT_MODEL, PIECE_BYTES, piecePaths, loadParts, warmPlan, describe };
