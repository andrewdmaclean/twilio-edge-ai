// SmolLM2 runner: onnxruntime + @huggingface/tokenizers, sampled decoding with KV cache.
// Kept free of Twilio globals so scripts/bench.cjs can use it directly.
// SMOL_ORT selects the runtime: 'onnxruntime-node' (native, default) or 'onnxruntime-web' (WASM, ~6x slower).
const ORT_PKG = process.env.SMOL_ORT || 'onnxruntime-node';
const ort = require(ORT_PKG);
const { Tokenizer } = require('@huggingface/tokenizers');
const IS_WASM = ORT_PKG === 'onnxruntime-web';

if (IS_WASM) ort.env.wasm.numThreads = Number(process.env.SMOL_THREADS || 1); // Functions get under one vCPU.

const IM_END = '<|im_end|>';

// examples: [[user, assistant], ...] few-shot turns placed before the real message.
function chatPrompt(system, user, examples = [], modelType = 'llama') {
  const turn = (role, text) => `<|im_start|>${role}\n${text}<|im_end|>\n`;
  const shots = examples.map(([u, a]) => turn('user', u) + turn('assistant', a)).join('');
  const prefix = `${turn('system', system)}${shots}${turn('user', user)}<|im_start|>assistant\n`;
  // Matches Qwen3's official chat template with enable_thinking=False.
  return modelType === 'qwen3' ? prefix + '<think>\n\n</think>\n\n' : prefix;
}

function int64(values, dims) {
  return new ort.Tensor('int64', BigInt64Array.from(values, BigInt), dims);
}

// Small models loop under greedy decoding, so: repetition penalty, no repeated 3-grams, then
// temperature + top-k sampling. temperature <= 0 falls back to greedy.
function sampleNext(logits, history, { temperature, topK, repetitionPenalty, noRepeatNgram }) {
  const [, seq, vocab] = logits.dims;
  const row = logits.data.subarray((seq - 1) * vocab, seq * vocab);
  const scores = Float32Array.from(row);

  for (const id of new Set(history)) scores[id] = scores[id] > 0 ? scores[id] / repetitionPenalty : scores[id] * repetitionPenalty;

  const n = noRepeatNgram;
  if (n > 1 && history.length >= n - 1) {
    const prefix = history.slice(-(n - 1)).join(',');
    for (let i = 0; i + n <= history.length; i++) {
      if (history.slice(i, i + n - 1).join(',') === prefix) scores[history[i + n - 1]] = -Infinity;
    }
  }

  const ranked = Array.from(scores.keys()).sort((a, b) => scores[b] - scores[a]).slice(0, Math.max(1, topK));
  if (temperature <= 0) return ranked[0];
  const max = scores[ranked[0]];
  const weights = ranked.map((id) => Math.exp((scores[id] - max) / temperature));
  let r = Math.random() * weights.reduce((a, b) => a + b, 0);
  for (let i = 0; i < ranked.length; i++) {
    r -= weights[i];
    if (r <= 0) return ranked[i];
  }
  return ranked[0];
}

// Cut at the first blank line / newline and drop a trailing half sentence.
function tidy(text) {
  let t = text.split(/\n/)[0].trim();
  const lastEnd = Math.max(t.lastIndexOf('. '), t.lastIndexOf('! '), t.lastIndexOf('? '), /[.!?]$/.test(t) ? t.length - 1 : -1);
  if (lastEnd > 20 && lastEnd < t.length - 1) t = t.slice(0, lastEnd + 1);
  return t.replace(/^["*]+|["*]+$/g, '').trim();
}

// modelBytes: Uint8Array of the .onnx file. tokenizerJson / tokenizerConfig / config: parsed JSON.
// config (the model's config.json) gives the KV-cache shape; it defaults to SmolLM2-135M's.
async function load({ modelBytes, tokenizerJson, tokenizerConfig, config = {} }) {
  const shape = {
    layers: config.num_hidden_layers ?? 30,
    kvHeads: config.num_key_value_heads ?? 3,
    headDim: config.head_dim ?? (config.hidden_size && config.num_attention_heads ? config.hidden_size / config.num_attention_heads : 64),
  };
  const session = await ort.InferenceSession.create(modelBytes, {
    enableCpuMemArena: false, enableMemPattern: false, executionProviders: [IS_WASM ? 'wasm' : 'cpu'],
    graphOptimizationLevel: process.env.SMOL_OPT || 'all',
    ...(IS_WASM ? {} : { intraOpNumThreads: Number(process.env.SMOL_THREADS || 1), interOpNumThreads: 1 }),
  });
  const tokenizer = new Tokenizer(tokenizerJson, tokenizerConfig);
  const eosIds = new Set([tokenizer.token_to_id(IM_END), tokenizerConfig.eos_token_id].filter((x) => x != null));
  const newlineIds = new Set(['Ċ', 'ĊĊ'].map((t) => tokenizer.token_to_id(t)).filter((x) => x != null));
  return { session, tokenizer, eosIds, newlineIds, shape, modelType: config.model_type };
}

const SAMPLING = { temperature: 0.3, topK: 20, repetitionPenalty: 1.3, noRepeatNgram: 3 };

// Generates until EOS, a newline, maxNewTokens, or the wall-clock deadline (ms since epoch).
async function generate(model, { system, user, examples = [], maxNewTokens = 32, deadline = Infinity, sampling = {} }) {
  const { session, tokenizer, eosIds, newlineIds, shape } = model;
  const opts = { ...SAMPLING, ...sampling };
  const promptIds = tokenizer.encode(chatPrompt(system, user, examples, model.modelType), { add_special_tokens: false }).ids;

  let past = {};
  for (let i = 0; i < shape.layers; i++) {
    const empty = new ort.Tensor('float32', new Float32Array(0), [1, shape.kvHeads, 0, shape.headDim]);
    past[`past_key_values.${i}.key`] = empty;
    past[`past_key_values.${i}.value`] = empty;
  }

  const out = [];
  let inputIds = promptIds;
  let pos = 0;
  let stopReason = 'max_tokens';
  try {
  for (let step = 0; step < maxNewTokens; step++) {
    if (Date.now() >= deadline) {
      stopReason = 'deadline';
      break;
    }
    const total = pos + inputIds.length;
    const feeds = {
      input_ids: int64(inputIds, [1, inputIds.length]),
      attention_mask: int64(new Array(total).fill(1), [1, total]),
      position_ids: int64(inputIds.map((_, i) => pos + i), [1, inputIds.length]),
      ...past,
    };
    let res;
    try { res = await session.run(feeds); }
    finally {
      for (const tensor of new Set(Object.values(feeds))) tensor.dispose?.();
      past = {};
    }
    const next = sampleNext(res.logits, out, opts);
    res.logits.dispose?.();

    const nextPast = {};
    for (let i = 0; i < shape.layers; i++) {
      nextPast[`past_key_values.${i}.key`] = res[`present.${i}.key`];
      nextPast[`past_key_values.${i}.value`] = res[`present.${i}.value`];
    }
    past = nextPast;
    pos = total;

    if (eosIds.has(next)) {
      stopReason = 'eos';
      break;
    }
    if (newlineIds.has(next) && out.length > 3) {
      stopReason = 'newline';
      break;
    }
    out.push(next);
    inputIds = [next];
  }

  } finally {
    for (const tensor of new Set(Object.values(past))) tensor.dispose?.();
  }
  return {
    text: tidy(tokenizer.decode(out, { skip_special_tokens: true })),
    tokens: out.length,
    promptTokens: promptIds.length,
    stopReason,
  };
}

module.exports = { load, generate, sampleNext, tidy, chatPrompt };
