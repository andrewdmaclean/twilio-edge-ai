// One test case against a llama-server. multi=true selects the case's adapter per request and pins its slot,
// so each task keeps its own prompt cache. guided=true lets code type grammar-forced text (scripts/guided-decode.cjs).
const { guidedComplete } = require(typeof Runtime !== 'undefined' ? Runtime.getFunctions()['guided-decode'].path : '../../scripts/guided-decode.cjs');
async function runCase(base,c,{multi=true,timeoutMs=9000,loaded=[0,1,2],slot=c.slot,guided=false}={}){
  const post=async(route,body)=>{const r=await fetch(base+route,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(timeoutMs)});if(!r.ok)throw new Error(route+' '+r.status+' '+(await r.text()).slice(0,200));return r.json();};
  const t0=Date.now();
  const {prompt}=await post('/apply-template',{messages:c.messages,...(c.tools?{tools:c.tools}:{})});
  const lora=multi?loaded.map((a,id)=>({id,scale:a===c.adapter?1:0})):undefined;
  const extra=multi?{lora,id_slot:slot}:{};
  if(guided&&c.grammar){
    const g=await guidedComplete(post,{prompt,grammar:c.grammar,nPredict:c.nPredict,temperature:c.temperature,seed:c.seed,extra});
    return {raw:g.text.trim(),totalMs:Date.now()-t0,passes:g.passes,forcedChars:g.forcedChars,promptN:g.promptN,promptMs:Math.round(g.promptMs)};
  }
  const r=await post('/completion',{prompt,grammar:c.grammar,n_predict:c.nPredict,temperature:c.temperature,seed:c.seed,cache_prompt:true,...extra});
  return {raw:(r.content||'').trim(),totalMs:Date.now()-t0,promptTokens:r.tokens_evaluated,cachedTokens:r.tokens_cached,
    promptMs:Math.round(r.timings?.prompt_ms??0),promptN:r.timings?.prompt_n,genMs:Math.round(r.timings?.predicted_ms??0),genN:r.timings?.predicted_n};
}
module.exports={runCase};
