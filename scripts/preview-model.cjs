const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const net = require('node:net');
const { opponentPrompt,validateOpponentPlan } = require('./opponent-prompt.cjs');
const { buildCommandPrompt } = require('./command-prompt.cjs');
const { toolCallGrammar } = require('../games/shared/grammars');
const { normalize, check, vagueAllowed } = require('../games/shared/commands');
const { createHash } = require('node:crypto');
const { guidedComplete } = require('./guided-decode.cjs');
const { VERSION } = require('./training-contract.cjs');
const root = path.resolve(__dirname, '..');
function runtimeArguments({modelPath,loraPath,port,native=false,context=4096,threads=1,gpuLayers=0}) {
  return ['-m',modelPath,...(native?[]:['--server','--gpu','disable']),'--host','127.0.0.1','--port',String(port),
    '-ngl',String(gpuLayers),'-t',String(threads),'-tb',String(threads),'-c',String(context),'-b','128','-ub','128','-np','1','--no-warmup',
    ...(loraPath?['--lora',loraPath]:[])];
}
function identity(file) {
  if(!fs.statSync(file).isFile())throw new Error('Model/adapter must be a file: '+file);
  const bytes=fs.readFileSync(file);
  if(bytes.subarray(0,4).toString()!=='GGUF')throw new Error('Model/adapter must be GGUF: '+file);
  return {path:file,sha256:createHash('sha256').update(bytes).digest('hex')};
}
function createModel(options={}) {
  let child, loading;
  const external=options.url??process.env.LLAMA_URL;
  let base = external;
  const promptVersion=options.promptVersion??process.env.PREVIEW_COMMAND_PROMPT??'legacy';
  const twillPrompt=options.opponentPrompt??process.env.TWILL_PROMPT??'legacy';
  if(!['legacy',VERSION,'phone-arcade-v3','phone-arcade-v4'].includes(promptVersion))throw new Error('Unknown PREVIEW_COMMAND_PROMPT: '+promptVersion);
  const gpuLayers=options.gpuLayers??Number(process.env.PREVIEW_GPU_LAYERS||0);
  const configuredLora=options.loraPath??process.env.PREVIEW_LORA;
  if(external&&configuredLora)throw new Error('PREVIEW_LORA requires a managed server. External adapter identity must be reported by its owner.');
  const loraPath=configuredLora?path.resolve(root,configuredLora):null;
  const reported=Object.hasOwn(options,'externalMetadata')?options.externalMetadata:(process.env.PREVIEW_EXTERNAL_METADATA?JSON.parse(process.env.PREVIEW_EXTERNAL_METADATA):null);
  const metadata={management:external?'external':'managed',decoding:(options.guided??process.env.GUIDED_DECODING==='1')?'guided':'server-grammar',promptVersion,opponentPrompt:twillPrompt,loaded:false,
    runtime:external?null:{threads:options.threads??1,context:options.context??4096,gpuLayers:gpuLayers},
    base:external?(reported?.base??{status:'unknown'}):{path:null},
    adapter:external?(reported?{status:'reported',identity:reported.adapter??null}:{status:'unknown'}):{status:loraPath?'configured':'none',path:loraPath}};
  function close() {if(child?.pid){try {process.kill(-child.pid,'SIGTERM');} catch {child.kill();}}}
  const modelPath = path.resolve(root, options.modelPath || process.env.PREVIEW_MODEL || 'hf/shortlist/granite-4.0-350m-Q4_K_M.gguf');
  if(!external)metadata.base.path=modelPath;
  async function ready() {
    if (external) return;
    if (!loading) loading = (async () => {
      if (!fs.existsSync(modelPath)) throw new Error('Preview model is missing. Set PREVIEW_MODEL to a local GGUF or LLAMA_URL to a running llama.cpp server.');
      metadata.base=identity(modelPath);
      if(loraPath)metadata.adapter={status:'configured',...identity(loraPath)};
      const native=Boolean(options.runtime||process.env.PREVIEW_RUNTIME);
      const runtime = path.resolve(root, options.runtime || process.env.PREVIEW_RUNTIME || process.env.LLAMAFILE || 'hf/runtime/llamafile-0.10.6-thin');
      if (!fs.existsSync(runtime)) throw new Error('Local llamafile runtime is missing. Set LLAMAFILE or LLAMA_URL.');
      const listener=net.createServer();
      await new Promise((resolve,reject)=>{listener.once('error',reject);listener.listen(0,'127.0.0.1',resolve);});
      const port=listener.address().port;
      await new Promise(resolve=>listener.close(resolve));
      base=`http://127.0.0.1:${port}`;
      const log = fs.openSync(options.logPath||path.join(root, 'hf/preview-runtime.log'), 'a');
      const argv=runtimeArguments({modelPath,loraPath,port,native,context:options.context??4096,threads:options.threads??1,gpuLayers:gpuLayers});
      child = spawn(native?runtime:'sh', native?argv:[runtime,...argv], {detached:true,stdio:['ignore',log,log]});
      fs.closeSync(log);
      let startupError;
      child.once('error', e => { startupError=e; });
      for (let i=0;i<240;i++) {
        if (startupError || child.exitCode !== null) throw new Error('Preview model could not start; see hf/preview-runtime.log.');
        try { if ((await fetch(`${base}/health`,{signal:AbortSignal.timeout(1000)})).ok) {
          metadata.loaded=true;if(loraPath)metadata.adapter.status='loaded';return;
        } } catch {}
        await new Promise(r=>setTimeout(r,250));
      }
      throw new Error('Model startup timed out; see hf/preview-runtime.log.');
    })().catch(e=>{close();loading=null;throw e;});
    await loading;
  }
  async function post(route, body) {
    const r=await fetch(base+route,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(60000)});
    if (!r.ok) throw new Error(`Model server returned ${r.status}. Check its configuration and log.`);
    return r.json();
  }
  async function complete({messages,tools,grammar,nPredict=160,temperature=0,seed=350}) {
    await ready();
    const {prompt}=await post('/apply-template',{messages,...(tools?{tools}:{})});
    if(typeof prompt!=='string')throw new Error('Model server did not render a chat prompt.');
    // GUIDED_DECODING=1: code types grammar-forced text and the model only makes the real choices (for slow CPUs).
    // requestExtra: per-request server fields, e.g. a LoRA choice and prompt-cache slot on a shared server.
    const extra=options.requestExtra||{};
    if(grammar&&(options.guided??process.env.GUIDED_DECODING==='1'))return (await guidedComplete(post,{prompt,grammar,nPredict,temperature,seed,extra})).text.trim();
    const result=await post('/completion',{prompt,grammar,n_predict:nPredict,temperature,seed,cache_prompt:true,...extra});
    return (result.content||'').trim();
  }
  return {
    name: external ? 'Configured llama.cpp model' : path.basename(modelPath)+(loraPath?' + '+path.basename(loraPath):''),
    get metadata(){return structuredClone(metadata);},
    ready, complete,
    async infer(game,text,state) {
      const {messages,tools,passTools}=buildCommandPrompt(game,text,state,{version:promptVersion});
      const raw=await complete({messages,tools:passTools===false?undefined:tools,grammar:toolCallGrammar(tools)});
      let call=null;
      try { const m=raw.match(/^<tool_call>\s*([\s\S]*?)\s*<\/tool_call>$/); if(m)call=JSON.parse(m[1]); } catch {}
      if (!call) return {raw,call:null,validation:{kind:'invalid',question:'The model did not return a complete tool call. Try again.'}};
      const validation=check(call,tools);
      if (validation.kind==='call') {
        const numbers=(normalize(text).match(/[+-]?\d+(?:\.\d+)?/g)||[]).map(Number);
        for(const [key,value] of Object.entries(call.arguments)) {
          if(typeof value==='number'&&!numbers.includes(value)&&!(/_change$/.test(key)&&numbers.includes(Math.abs(value)))&&!(vagueAllowed(call,key,value)&&(call.name!=='adjust'||numbers.length===0))) return {raw,call,validation:{kind:'ask',question:`The model supplied ${key} without an explicit matching number. Please state ${key}.`}};
        }
      }
      return {raw,call,validation};
    },
    async opponent(state) {
      const {messages,grammar,observation}=opponentPrompt(state,twillPrompt);
      const raw=await complete({messages,grammar,nPredict:120,temperature:0.45});
      let plan;
      try {plan=JSON.parse(raw);} catch {throw new Error('TWILL returned an incomplete shot plan.');}
      if(!validateOpponentPlan(plan,state))throw new Error('TWILL returned an invalid or repeated failed action.');
      return {raw,call:{name:plan.name,arguments:plan.arguments},reply:plan.reply,observation,validation:{kind:'call'}};
    },
    close
  };
}
module.exports={createModel,runtimeArguments};
