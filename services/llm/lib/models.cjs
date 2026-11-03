// The models twilio-llm can run, one at a time per container, picked in the playground. Pinned Hugging Face files
// (revision + sha256), all Apache-2.0. Text models answer JSON and Text setups; decision models answer Decide setups. Granite ships with the first deploy (setup.sh); each other model is added on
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
  // Decision models ("System 1"): no text generation. They answer typed questions about a message (pick one option,
  // yes/no, a score) with a probability for every answer, in one pass per question (llama-server /v1/systemone). Each
  // question re-reads the whole message, so a setup asks at most maxQuestions (measured on Twilio, 2026-11-03,
  // research/twilio-bench). Laya reads each prompt in one batch, so these get a 512-token batch and one slot.
  'laya-multilingual': { name: 'Laya multilingual', maker: 'Convai Innovations', params: '322M', quant: 'Q8_0', kind: 'decision', maxQuestions: 2,
    args: ['-np', '1', '-c', '512', '-b', '512', '-ub', '512'], // 2.0-2.6 s per question; GGUF conversion of convaiinnovations/laya-multilingual
    repo: 'andreilungeanu/laya-multilingual-GGUF', file: 'Laya-Multilingual-Q8_0.gguf', revision: 'd481f236dfe356b8f9049653c45f9cfd1bc6c96a',
    sha256: 'bf1b31125292b8b159efd749271e8a797352d1ba629be1b77d58440942436f5a', bytes: 356866496 },
  'julia-1': { name: 'Julia-1', maker: 'Supersonic Labs', params: '144M', quant: 'Q8_0', kind: 'decision', maxQuestions: 4,
    args: ['-np', '1', '-c', '512', '-b', '512', '-ub', '512'], // 0.5-1.0 s per question; less accurate than Laya
    repo: 'ggml-org/Julia-1-GGUF', file: 'Julia-1-Q8_0.gguf', revision: '1e6b48a6983d7467f8eedc2cb0d21267b5fc052d',
    sha256: '1ea6a7e87156eeeda88cb7a36a61265b37ba7b993897b7289b99aea5b5e47069', bytes: 168166496 },
};
const isDecision = id => MODELS[id]?.kind === 'decision';
// A model downloads in parts of at most 5 pieces (100 MB, ~6 s on Twilio) so each part fits in one Function call.
const DEFAULT_MODEL = 'granite-4.0-350m', PIECE_BYTES = 20000000, PIECES_PER_LOAD = 5;
// Published paths of a model's pieces in the Service.
const piecePaths = id => Array.from({ length: Math.ceil(MODELS[id].bytes / PIECE_BYTES) }, (_, i) => `/models/${id}/${String(i).padStart(2, '0')}.bin`);
const loadParts = id => Math.ceil(piecePaths(id).length / PIECES_PER_LOAD);
// Warm-up chunks for a model: [[slot, tokens], ...] covering the longest setup (~800 tokens) plus a short message.
// A shorter setup is cached after its first chunks and the rest are skipped.
// A decision model keeps no prompt (it reads each question with the whole message), so it has nothing to warm.
const warmPlan = id => (isDecision(id) ? [] : Array.from({ length: Math.ceil(900 / MODELS[id].chunk) }, (_, i) => ['main', (i + 1) * MODELS[id].chunk]));
// What the playground shows for a model.
const describe = id => { const m = MODELS[id]; return { id, name: m.name, maker: m.maker, params: m.params, quant: m.quant, mb: Math.round(m.bytes / 1e6),
  kind: m.kind || 'text', ...(m.maxQuestions ? { maxQuestions: m.maxQuestions } : {}) }; };
module.exports = { MODELS, DEFAULT_MODEL, PIECE_BYTES, piecePaths, loadParts, warmPlan, describe, isDecision };
