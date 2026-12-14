const test=require('node:test'),assert=require('node:assert/strict');
const llm=require('../services/llm/lib/llm.cjs');
const {createApp,sameSecret}=require('../services/llm/lib/app.cjs');
// A stand-in model server (one character = one token) and Sync, so the app logic runs without a model.
function rig({freshTokens=100}={}){
  const calls=[],docs=new Map(),items=[];let warmSteps=0,stepsDone=0;
  global.fetch=async(url,{body})=>{const route=new URL(url).pathname,b=JSON.parse(body);calls.push({route,b});
    const out=route==='/apply-template'?{prompt:b.messages.map(m=>`<${m.role}>${m.content}`).join('')}:route==='/tokenize'?{tokens:[...b.content].map(c=>c.charCodeAt(0))}:{};
    return {ok:true,json:async()=>out};};
  let model=null;const used=[];
  const server={BASE:'http://model',extraFor:slot=>({id_slot:['main','api'].indexOf(slot)}),resetWarm:()=>{stepsDone=Math.min(stepsDone,3);},
    use:m=>{used.push(m);if(m.id!==model){model=m.id;stepsDone=0;}},
    status:()=>({ready:stepsDone>=4,next:stepsDone>=4?null:stepsDone<3?'load':'x',done:stepsDone,steps:4,model}),step:async()=>{warmSteps++;stepsDone++;return server.status();}};
  const sync={getDoc:async n=>docs.get(n)??null,setDoc:async(n,d)=>{docs.set(n,{data:structuredClone(d)});return '1';},addItem:async(l,d)=>{items.push({l,d});return items.length;}};
  let t=1000;const have=['granite-4.0-350m','smollm2-135m'];
  const app=createApp({server,sync,now:()=>(t+=10),freshTokens,available:()=>have});
  return {app,calls,items,docs,used,have,warm:async()=>{for(let i=0;i<10&&!(await app.ready());i++)await app.warmStep({});return warmSteps;}};
}
const realTurn=llm.turn,realChat=llm.chat;
test.afterEach(()=>{llm.turn=realTurn;llm.chat=realChat;});
const fakeChat=(text,json=null)=>async()=>({done:true,text,json,passes:5,promptTokens:50,cachedTokens:40});

test('not ready until the live setup is warmed; saving a new setup re-warms it',async()=>{
  const r=rig();
  assert.equal(await r.app.ready(),false);
  assert.equal((await r.app.runTurn({source:'sms',input:'hi'})).status,'warming');
  await r.warm();assert.equal(await r.app.ready(),true);
  const saved=await r.app.saveSetup({...llm.PRESETS['lead-capture'],preset:'lead-capture'});
  assert.ok(saved.version>0);
  assert.equal(await r.app.ready(),false,'the cached prompt belongs to the old setup');
  await r.warm();assert.equal(await r.app.ready(),true);
  assert.equal((await r.app.getSetup()).name,'Lead capture');
});
test('a missing or broken saved setup falls back to the callback default',async()=>{
  const r=rig();assert.equal((await r.app.getSetup()).preset,'callback');
  r.docs.set('config',{data:{system:''}});assert.equal((await r.app.getSetup()).preset,'callback');
});
test('turn log: the LLM turn only, never caller details',async()=>{
  const r=rig();await r.warm();
  llm.turn=async()=>({status:'ok',output:{name:'Maya',topic:'my delivery',time:null},reply:'Thanks Maya! You requested a callback about my delivery. Is that right?',passes:9,promptTokens:180,cachedTokens:170});
  const e=await r.app.runTurn({source:'voice',input:'Maya here, call about my delivery',convo:'c0ffee12'});
  assert.equal(e.reply,'Thanks Maya! You requested a callback about my delivery. Is that right?');
  assert.equal(r.items.length,1);assert.equal(r.items[0].l,'turns');
  assert.deepEqual(Object.keys(r.items[0].d).sort(),['at','cachedTokens','convo','id','input','model','ms','output','passes','promptTokens','reply','setup','source','status','version']);
});
test('API: OpenAI response shape; no system message uses the live setup (grounded)',async()=>{
  const r=rig();await r.warm();
  llm.chat=fakeChat('{"name":"Maya","topic":"a refund","time":"after 3pm"}',{name:'Maya',topic:'a refund',time:'after 3pm'});
  const res=await r.app.chatCompletion({model:'granite-4.0-350m',messages:[{role:'user',content:'Maya, call after 3pm'}]});
  assert.equal(res.status,200);
  const b=res.body;assert.equal(b.object,'chat.completion');assert.equal(b.choices[0].message.role,'assistant');assert.equal(b.choices[0].finish_reason,'stop');
  assert.deepEqual(JSON.parse(b.choices[0].message.content),{name:'Maya',topic:null,time:'after 3pm'},'a refund was not said');
  assert.equal(b.usage.total_tokens,b.usage.prompt_tokens+b.usage.completion_tokens);
  assert.equal(r.items.at(-1).d.source,'api');
});
test('API: a cold model answers 503 + Retry-After after one warm-up step; bad requests get 400',async()=>{
  const r=rig();
  const cold=await r.app.chatCompletion({messages:[{role:'user',content:'hi'}]},{});
  assert.equal(cold.status,503);assert.equal(cold.headers['Retry-After'],'10');assert.equal(cold.body.error.code,'warming_up');
  for(const [body,re] of [[{messages:[]},/messages/],[{messages:[{role:'user',content:'x'}],stream:true},/stream/],
    [{messages:[{role:'tool',content:'x'}]},/roles/],[{messages:[{role:'user',content:'x'}],response_format:{type:'json_object'}},/json_schema/]])
    assert.match((await r.app.chatCompletion(body,{})).body.error.message,re);
});
test('API: a long new prompt is read in chunks in its own slot, then only the changed part is processed',async()=>{
  const r=rig();await r.warm();llm.chat=fakeChat('ok');
  const system='s'.repeat(400),ask=content=>r.app.chatCompletion({messages:[{role:'system',content:system},{role:'user',content}]},{});
  const seen=[];let res;
  for(let i=0;i<6;i++){res=await ask('first question');if(res.status!==503)break;seen.push(res.body.error.message);assert.equal(res.headers['Retry-After'],'1');}
  assert.equal(res.status,200);assert.equal(seen.length,3,seen.join(' | '));
  const prefills=r.calls.filter(c=>c.route==='/completion');
  assert.deepEqual(prefills.map(c=>[c.b.prompt.length,c.b.id_slot]),[[150,1],[300,1],[428,1]]);
  assert.equal((await ask('a different question')).status,200,'same system prompt: answered at once');
});
test('secrets compare by value only',()=>{
  assert.ok(sameSecret('abc','abc'));assert.ok(!sameSecret('abc','abd'));assert.ok(!sameSecret(undefined,'abc'));assert.ok(!sameSecret('',''));
});
test('models: saving another model switches the container to it; a missing model is refused or falls back',async()=>{
  const r=rig();await r.warm();
  assert.equal(r.used.at(-1).id,'granite-4.0-350m');assert.deepEqual(r.used.at(-1).warm.slice(0,2),[['main',150],['main',300]]);
  await assert.rejects(r.app.saveSetup({...llm.PRESETS.callback,model:'smollm2-360m'}),/model.sh add smollm2-360m/);
  await assert.rejects(r.app.saveSetup({...llm.PRESETS.callback,model:'gpt-9'}),/Unknown model/);
  await r.app.saveSetup({...llm.PRESETS.callback,model:'smollm2-135m'});
  assert.equal(await r.app.ready(),false,'the old model is still loaded');
  await r.warm();
  assert.equal(r.used.at(-1).id,'smollm2-135m');assert.equal(r.used.at(-1).warm[0][1],300,'its own warm-up chunk');
  assert.equal(await r.app.ready(),true);
  llm.chat=fakeChat('ok');
  assert.equal((await r.app.chatCompletion({messages:[{role:'user',content:'hi'}]},{})).body.model,'smollm2-135m');
  r.have.splice(1);// the model was removed from the Service
  assert.equal((await r.app.getSetup()).model,'granite-4.0-350m');
  assert.deepEqual(r.app.models().data.map(m=>m.id),['granite-4.0-350m']);
});
test('playground edits: run on the live model in the api slot, read in chunks first, logged as unsaved; bad edits refused',async()=>{
  const r=rig({freshTokens:100});await r.warm();
  let extra=null;llm.turn=async(post,setup,input,o)=>{extra=o.extra;return {status:'ok',output:'Hi there!',reply:'Hi there!',passes:3,promptTokens:400,cachedTokens:390};};
  const draft={...llm.PRESETS.blank,system:'s'.repeat(400),model:'smollm2-135m'};
  const seen=[];let res;
  for(let i=0;i<6;i++){res=await r.app.runTurn({source:'playground',input:'hello',draft});if(res.status!=='reading')break;seen.push(res.upto);}
  assert.deepEqual(seen,[150,300,419]);assert.equal(res.status,'ok');assert.deepEqual(extra,{id_slot:1},'api slot, not the live setup\'s');
  assert.equal(res.model,'granite-4.0-350m','edits run on the live model');assert.match(res.setup,/unsaved edits/);assert.equal(res.version,null);
  assert.equal((await r.app.runTurn({source:'playground',input:'again',draft})).status,'ok','same edits: answered at once');
  const bad=await r.app.runTurn({source:'playground',input:'hi',draft:{...llm.PRESETS.blank,examples:[['hello','']]}});
  assert.equal(bad.status,'invalid');assert.match(bad.error,/add the reply/);
  assert.equal((await r.app.getSetup()).preset,'callback','the live setup is untouched');
});
test('warm-up: a failed step is reported, not thrown, so texts and calls just try again; parts follow the model',async()=>{
  const r=rig();
  await r.app.warmStep({});assert.equal(r.used.at(-1).parts,3,'Granite: 12 pieces in 3 parts');
  const server={BASE:'http://model',extraFor:()=>({id_slot:0}),resetWarm(){},use(){},status:()=>({ready:false,next:'warm:main:150',done:4,steps:8,model:'granite-4.0-350m'}),
    step:async()=>{throw new Error('The operation was aborted due to timeout');}};
  const failing=createApp({server,sync:{getDoc:async()=>null,setDoc:async()=>'1',addItem:async()=>1}});
  const res=await failing.warmStep({});
  assert.equal(res.ready,false);assert.match(res.stepError,/timeout/);assert.equal(res.error,undefined,'not "error": the playground treats that as a failure');
  assert.equal(require('../services/llm/lib/models.cjs').loadParts('qwen2.5-0.5b'),4);
});
test('setup reading: a Sync hiccup keeps the last setup (never the default by mistake); an invalid saved setup is flagged',async()=>{
  const r=rig();
  await r.app.saveSetup({...llm.PRESETS['lead-capture'],preset:'lead-capture'});
  assert.equal((await r.app.getSetup()).name,'Lead capture');
  // Sync fails twice in a row (the read and its retry): the last setup this copy read is used.
  const real=r.docs.get.bind(r.docs);let failures=2;
  const sync={getDoc:async n=>{if(failures-->0)throw new Error('Sync document config: 503');return r.docs.get(n)??null;},setDoc:async()=>'1',addItem:async()=>1};
  const {createApp:make}=require('../services/llm/lib/app.cjs');
  const fresh=make({server:{status:()=>({}),use(){},resetWarm(){},extraFor:()=>({})},sync});
  await assert.rejects(fresh.getSetup(),/Could not read the setup/,'a new copy with nothing read yet says so instead of guessing');
  failures=0;assert.equal((await fresh.getSetup()).name,'Lead capture');
  failures=2;assert.equal((await fresh.getSetup()).name,'Lead capture','hiccup: last good setup');
  failures=1;assert.equal((await fresh.getSetup()).name,'Lead capture','one failure: the retry reads it');
  // A saved setup a later update no longer accepts: the default runs, and the playground gets the problem and the original.
  r.docs.set('config',{data:{...llm.PRESETS.blank,examples:[['hello','']],version:5}});
  const s=await r.app.getSetup();
  assert.equal(s.preset,'callback');assert.match(s.problem,/add the reply/);assert.deepEqual(s.saved.examples,[['hello','']]);
});
