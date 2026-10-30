// Official LFM2.5 Q4 ONNX exports: convolution state plus attention KV cache.
const ort = require('onnxruntime-node');
const { Tokenizer } = require('@huggingface/tokenizers');
const { sampleNext, tidy } = require('./smol.private');
const dispose = (values) => { for (const t of new Set(Object.values(values))) t.dispose?.(); };
const i64 = (a) => new ort.Tensor('int64', BigInt64Array.from(a, BigInt), [1, a.length]);
async function load({ modelBytes, tokenizerJson, tokenizerConfig, config }) {
  const session = await ort.InferenceSession.create(modelBytes, { enableCpuMemArena: false, enableMemPattern: false, executionProviders: ['cpu'], intraOpNumThreads: 1, interOpNumThreads: 1, graphOptimizationLevel: 'all' });
  return { session, tokenizer: new Tokenizer(tokenizerJson, tokenizerConfig), config };
}
async function generate({ session, tokenizer, config }, { system, user, examples = [], maxNewTokens = 24, deadline = Infinity, sampling = {} }) {
  const turn = (role, text) => `<|im_start|>${role}\n${text}<|im_end|>\n`;
  const prompt = '<|startoftext|>' + turn('system', system) + examples.map(([u,a]) => turn('user',u)+turn('assistant',a)).join('') + turn('user',user) + '<|im_start|>assistant\n';
  let ids = tokenizer.encode(prompt, { add_special_tokens: false }).ids;
  const promptTokens = ids.length;
  const opts = { temperature: 0.1, topK: 50, repetitionPenalty: 1.05, noRepeatNgram: 3, ...sampling };
  let cache = {};
  const mapping = {};
  config.layer_types.forEach((type,i) => {
    if (type === 'conv') {
      const dims = [1, config.hidden_size, config.conv_L_cache];
      cache[`past_conv.${i}`] = new ort.Tensor('float32', new Float32Array(dims.reduce((a,b)=>a*b,1)), dims);
      mapping[`past_conv.${i}`] = `present_conv.${i}`;
    } else for (const suffix of ['key','value']) {
      const key = `past_key_values.${i}.${suffix}`;
      cache[key] = new ort.Tensor('float32', new Float32Array(0), [1, config.num_key_value_heads, 0, config.hidden_size/config.num_attention_heads]);
      mapping[key] = `present.${i}.${suffix}`;
    }
  });
  let pos = 0, stopReason = 'max_tokens';
  const output = [];
  try {
    for (let step=0; step<maxNewTokens; step++) {
      if (Date.now() >= deadline) { stopReason='deadline'; break; }
      const total = pos + ids.length;
      const feeds = { input_ids: i64(ids), attention_mask: i64(new Array(total).fill(1)), position_ids: i64(ids.map((_,i)=>pos+i)), ...cache };
      if (!session.inputNames.includes('position_ids')) { feeds.position_ids.dispose(); delete feeds.position_ids; }
      if (session.inputNames.includes('num_logits_to_keep')) feeds.num_logits_to_keep = new ort.Tensor('int64', BigInt64Array.of(1n), []);
      let result;
      try { result = await session.run(feeds); }
      finally { dispose(feeds); cache = {}; }
      for (const [key,value] of Object.entries(mapping)) cache[key] = result[value];
      let next;
      try { next = sampleNext(result.logits, output, opts); }
      finally { result.logits.dispose(); }
      if (next === config.eos_token_id || next === tokenizer.token_to_id('<|im_end|>')) { stopReason='eos'; break; }
      output.push(next);
      if (tokenizer.decode(output, { skip_special_tokens: true }).includes('\n')) { stopReason='newline'; break; }
      ids = [next]; pos=total;
    }
  } finally { dispose(cache); }
  return { text: tidy(tokenizer.decode(output, { skip_special_tokens: true })), tokens: output.length, promptTokens, stopReason };
}
module.exports = { load, generate };
