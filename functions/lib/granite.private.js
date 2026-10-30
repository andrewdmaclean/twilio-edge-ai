// Granite 4.0 hybrid ONNX: attention KV, convolution and SSM state.
const ort = require('onnxruntime-node');
const { Tokenizer } = require('@huggingface/tokenizers');
const { sampleNext, tidy } = require('./smol.private');
const dispose = (values) => { for (const t of new Set(Object.values(values))) t.dispose?.(); };
const int64 = (values, dims = [1, values.length]) => new ort.Tensor('int64', BigInt64Array.from(values, BigInt), dims);
function chatPrompt(system, user, examples = []) {
  const turn = (role, text) => `<|start_of_role|>${role}<|end_of_role|>${text}<|end_of_text|>\n`;
  return turn('system',system) + examples.map(([u,a])=>turn('user',u)+turn('assistant',a)).join('') + turn('user',user) + '<|start_of_role|>assistant<|end_of_role|>';
}
async function load({ modelBytes, tokenizerJson, tokenizerConfig, config }) {
  const session = await ort.InferenceSession.create(modelBytes, {executionProviders:['cpu'],intraOpNumThreads:1,interOpNumThreads:1,enableCpuMemArena:false,enableMemPattern:false,graphOptimizationLevel:'all'});
  const stateSpecs = session.inputMetadata.filter((m)=>m.name.startsWith('past_')).map((m)=>{
    if (!m.isTensor || m.type !== 'float32') throw new Error(`Unsupported state type for ${m.name}`);
    const dims = m.shape.map((d)=>{
      if (typeof d === 'number') return d;
      if (d === 'batch_size') return 1;
      if (d === 'past_sequence_length') return 0;
      throw new Error(`Unsupported state dimension ${m.name}: ${d}`);
    });
    return {name:m.name, dims, output:m.name.replace('past_key_values','present').replace('past_','present_')};
  });
  return { session, tokenizer:new Tokenizer(tokenizerJson,tokenizerConfig), config, stateSpecs };
}
async function generate({session,tokenizer,config,stateSpecs}, {system,user,examples=[],maxNewTokens=24,deadline=Infinity,sampling={}}) {
  let ids=tokenizer.encode(chatPrompt(system,user,examples),{add_special_tokens:false}).ids;
  const promptTokens=ids.length;
  const opts={temperature:0,topK:20,repetitionPenalty:1.3,noRepeatNgram:3,...sampling};
  let cache={};
  for (const spec of stateSpecs) cache[spec.name]=new ort.Tensor('float32',new Float32Array(spec.dims.reduce((a,b)=>a*b,1)),spec.dims);
  const out=[];
  let total=0,stopReason='max_tokens';
  try {
    for(let step=0;step<maxNewTokens;step++) {
      if(Date.now()>=deadline){stopReason='deadline';break;}
      const positions=ids.map((_,i)=>total+i);
      total+=ids.length;
      const feeds={input_ids:int64(ids),attention_mask:int64(new Array(total).fill(1)),num_logits_to_keep:int64([1],[]),...cache};
      if(session.inputNames.includes('position_ids')) feeds.position_ids=int64(positions);
      let result;
      try {result=await session.run(feeds);} finally {dispose(feeds);cache={};}
      for(const spec of stateSpecs) cache[spec.name]=result[spec.output];
      let next;
      try {next=sampleNext(result.logits,out,opts);} finally {dispose(Object.fromEntries(Object.entries(result).filter(([k])=>!stateSpecs.some((s)=>s.output===k))));}
      if(next===config.eos_token_id){stopReason='eos';break;}
      out.push(next);
      if(tokenizer.decode(out,{skip_special_tokens:true}).includes('\n')){stopReason='newline';break;}
      ids=[next];
    }
  } finally {dispose(cache);}
  return {text:tidy(tokenizer.decode(out,{skip_special_tokens:true})),tokens:out.length,promptTokens,stopReason};
}
module.exports={load,generate,chatPrompt};
