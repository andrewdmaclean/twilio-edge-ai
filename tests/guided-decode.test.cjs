const test=require('node:test'),assert=require('node:assert/strict');
const {parseGbnf,advance,complete,forced,guidedComplete}=require('../scripts/guided-decode.cjs');
const {toolCallGrammar}=require('../games/shared/grammars');
const {buildCommandPrompt}=require('../scripts/command-prompt.cjs');
const {previews}=require('../assets/ui/state');
const {grammar:designerGrammar}=require('../scripts/puzzle-designer.cjs');
const tools=buildCommandPrompt('tanks','fire',previews.tanks,{version:'phone-arcade-v2'}).tools;
const start=g=>[{node:g.root,rest:null}];
test('grammar walker accepts valid calls, rejects invalid ones and finds forced text',()=>{
  const g=parseGbnf(toolCallGrammar(tools));
  assert.equal(forced(g,start(g)),'<tool_call>\n{"name": "');
  const ok=advance(g,start(g),'<tool_call>\n{"name": "fire", "arguments": {"angle": 32, "power": null}}\n</tool_call>');
  assert.ok(ok.length&&complete(g,ok));
  assert.equal(advance(g,start(g),'<tool_call>\n{"name": "fly"').length,0);
  assert.equal(forced(g,advance(g,start(g),'<tool_call>\n{"name": "ne')),'w_match", "arguments": {}}\n</tool_call>');
});
// Fake llama-server: tokens are single characters; the "model" prefers a scripted answer, then end-of-text.
function fake(answer,{wrongFirst}={}) {
  let calls=0;
  return {post:async(route,body)=>{
    if(route==='/tokenize'){const s=body.content;return {tokens:body.with_pieces?[...s].map((c,i)=>({id:1000+i,piece:c})):[...s].map(()=>1)};}
    calls++;
    const typed=body.prompt.length-PROMPT.length,next=answer[typed-1+1]??null;
    const top=[...(wrongFirst?[{id:1,token:'zzz',logprob:-0.01}]:[]),next===null?{id:0,token:'',logprob:-0.1}:{id:2,token:next,logprob:-0.2},{id:3,token:'',logprob:-3}];
    return {completion_probabilities:[{top_logprobs:top}],timings:{prompt_ms:1,prompt_n:1}};
  },calls:()=>calls};
}
const PROMPT='p';
test('guided decoding types forced text and lets the model choose, skipping invalid candidates',async()=>{
  // The fake model only "knows" the full answer string; it is asked one character at a time.
  const answer='<tool_call>\n{"name": "fire", "arguments": {"angle": 32, "power": 74}}\n</tool_call>';
  const f=fake(answer,{wrongFirst:true});
  const out=await guidedComplete(async(route,body)=>{
    if(route==='/completion')body={...body,prompt:body.prompt};
    return f.post(route,body);
  },{prompt:PROMPT,grammar:toolCallGrammar(tools),temperature:0});
  assert.equal(out.text,answer);
  assert.ok(out.passes<answer.length/3,`only real choices cost a pass (${out.passes})`);
});
test('guided decoding ends only where the grammar is complete',async()=>{
  const answer='fixed: ball 3 2, bucket 9 10\nbin: ramp\nsolution: ramp 3 4';
  const out=await guidedComplete(fake(answer).post,{prompt:PROMPT,grammar:designerGrammar(),temperature:0,nPredict:200});
  assert.equal(out.text,answer);
});
test('a deadline stops decoding and resume continues to the identical result',async()=>{
  const answer='<tool_call>\n{"name": "move", "arguments": {"direction": "left", "distance": 25}}\n</tool_call>';
  const g={prompt:PROMPT,grammar:toolCallGrammar(tools),temperature:.7,seed:9};
  const whole=await guidedComplete(fake(answer).post,g);
  // A clock that ticks once per check: each call gets 3 checks before its deadline.
  let t=0,out=null,calls=0;const now=()=>t++;
  do {calls++;out=await guidedComplete(fake(answer).post,{...g,now,deadline:t+3,resume:out?.resume});} while(!out.done&&calls<50);
  assert.ok(calls>2,'stopped and resumed several times');
  assert.equal(out.text,whole.text);assert.equal(out.passes,whole.passes);
});
