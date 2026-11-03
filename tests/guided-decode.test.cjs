const test=require('node:test'),assert=require('node:assert/strict');
const {parseGbnf,advance,complete,forced,guidedComplete}=require('../scripts/guided-decode.cjs');
// Self-contained grammars: a JSON object with an enum, a number and a nullable field (the shape the system-prompt
// benchmark and an OpenAI-style tool call use), and a repeated list that only the model may end.
const OBJECT=String.raw`root ::= "{\"tool\": " tool ", \"order_id\": " (id | "null") ", \"minutes\": " num "}"
tool ::= "\"lookup_order\"" | "\"schedule_callback\"" | "\"transfer_to_human\"" | "\"none\""
id ::= "\"" [A-Z0-9-]{1,12} "\""
num ::= [0-9] | [1-9] [0-9]`;
const LIST=String.raw`root ::= "tags: " tag (", " tag)*
tag ::= "billing" | "bug" | "urgent" | "question"`;
const start=g=>[{node:g.root,rest:null}];
test('grammar walker accepts valid output, rejects invalid output and finds forced text',()=>{
  const g=parseGbnf(OBJECT);
  assert.equal(forced(g,start(g)),'{"tool": "');
  const ok=advance(g,start(g),'{"tool": "lookup_order", "order_id": "A-7731", "minutes": 15}');
  assert.ok(ok.length&&complete(g,ok));
  assert.equal(advance(g,start(g),'{"tool": "fly"').length,0);
  assert.equal(forced(g,advance(g,start(g),'{"tool": "tr')),'ansfer_to_human", "order_id": ');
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
  const answer='{"tool": "schedule_callback", "order_id": null, "minutes": 30}';
  const f=fake(answer,{wrongFirst:true});
  const out=await guidedComplete(async(route,body)=>{
    if(route==='/completion')body={...body,prompt:body.prompt};
    return f.post(route,body);
  },{prompt:PROMPT,grammar:OBJECT,temperature:0});
  assert.equal(out.text,answer);
  assert.ok(out.passes<answer.length/3,`only real choices cost a pass (${out.passes})`);
});
test('guided decoding ends only where the grammar is complete',async()=>{
  const answer='tags: billing, urgent';
  const out=await guidedComplete(fake(answer).post,{prompt:PROMPT,grammar:LIST,temperature:0,nPredict:200});
  assert.equal(out.text,answer);
});
test('a deadline stops decoding and resume continues to the identical result',async()=>{
  const answer='{"tool": "lookup_order", "order_id": "48213", "minutes": 5}';
  const g={prompt:PROMPT,grammar:OBJECT,temperature:.7,seed:9};
  const whole=await guidedComplete(fake(answer).post,g);
  // A clock that ticks once per check: each call gets 3 checks before its deadline.
  let t=0,out=null,calls=0;const now=()=>t++;
  do {calls++;out=await guidedComplete(fake(answer).post,{...g,now,deadline:t+3,resume:out?.resume});} while(!out.done&&calls<50);
  assert.ok(calls>2,'stopped and resumed several times');
  assert.equal(out.text,whole.text);assert.equal(out.passes,whole.passes);
});
