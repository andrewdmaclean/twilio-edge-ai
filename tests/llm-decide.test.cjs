const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs'),os=require('node:os');
const llm=require('../services/llm/lib/llm.cjs');
const {createApp}=require('../services/llm/lib/app.cjs');
// Decide setups: decision models (Laya multilingual, Julia-1) answer questions through llama-server /v1/systemone.
const router=llm.PRESETS['support-router'];
const answers={team:{type:'choice',choice:'billing',probabilities:{billing:0.91,technical:0.03,account:0.03,shipping:0.02,other:0.01},confidence:0.9},
  urgency:{type:'choice',choice:'high',probabilities:{low:0.1,medium:0.16,high:0.74},confidence:0.6}};

test('a Decide setup needs a decision model, within that model\'s question limit; questions are checked',()=>{
  const s=llm.validateConfig(router);
  assert.equal(s.model,'laya-multilingual','no model given: the default decision model');assert.equal(s.mode,'decide');assert.equal(s.system,'');
  assert.throws(()=>llm.validateConfig({...router,model:'granite-4.0-350m'}),/need a decision model/);
  assert.throws(()=>llm.validateConfig({...llm.PRESETS.superhero,model:'julia-1'}),/decision model: it answers Decide setups/);
  const three=[...router.questions,{name:'human',type:'yesno',instructions:'Does the customer ask for a person?'}];
  assert.throws(()=>llm.validateConfig({...router,questions:three}),/at most 2 questions/);
  assert.equal(llm.validateConfig({...router,model:'julia-1',questions:three}).questions.length,3,'Julia-1 answers up to 4');
  const one=q=>()=>llm.validateConfig({...router,questions:[{name:'q',type:'choice',instructions:'Which?',options:[{name:'a'},{name:'b'}],...q}]});
  assert.ok(one({})());
  assert.throws(one({name:'Team'}),/lowercase/);assert.throws(one({options:[{name:'a'}]}),/2-8 options/);
  assert.throws(one({instructions:''}),/write the question/);assert.throws(one({options:[{name:'a'},{name:'a'}]}),/unique/);
  assert.throws(one({options:[{name:'a',description:'x'.repeat(81)},{name:'b'}]}),/at most 80/);
  assert.throws(one({type:'score',levels:['only one']}),/2-5 levels/);
  assert.throws(()=>llm.validateConfig({...router,questions:[]}),/at least one question/);
});
test('questions become TypeSafe questions; answers fill the template and keep every option\'s probability',async()=>{
  const setup=llm.validateConfig({...router,model:'julia-1',questions:[...router.questions,{name:'human',type:'yesno',instructions:'Does the customer ask for a person?'},
    {name:'mood',type:'score',instructions:'How upset are they?',levels:['calm','annoyed','angry']}]});
  const q=llm.systemoneQuestions(setup.questions);
  assert.deepEqual(q.team.criteria.billing,'payments, charges, refunds, invoices');
  assert.deepEqual(q.human,{type:'noul',instructions:'Does the customer ask for a person?'});
  assert.deepEqual(q.mood,{type:'score',instructions:'How upset are they?',criteria:['calm','annoyed','angry']});
  let sent=null;
  const post=async(route,body,ms)=>{sent={route,body,ms};return {answers:{...answers,human:{type:'noul',noul:0.2},mood:{type:'score',score:1.6,probabilities:{0:0.1,1:0.2,2:0.7}}},usage:{input_tokens:240,output_tokens:0}};};
  const r=await llm.turn(post,setup,'  I was charged twice, fix it now  ',{deadline:Date.now()+7000});
  assert.equal(sent.route,'/v1/systemone');assert.equal(sent.body.state,'I was charged twice, fix it now');assert.ok(sent.ms<=7000&&sent.ms>=1000);
  assert.deepEqual(r.output,{team:'billing',urgency:'high',human:'no',mood:'angry'});
  assert.equal(r.reply,'Thanks! This goes to our billing team, high priority. Someone will get back to you soon.');
  assert.deepEqual(r.probabilities.human,{yes:0.2,no:0.8});assert.equal(r.probabilities.mood.angry,0.7);assert.equal(r.probabilities.team.billing,0.91);
  assert.equal(r.status,'ok');assert.equal(r.passes,4);assert.equal(r.promptTokens,240);
  const slow=await llm.turn(async()=>{const e=new Error('The operation was aborted due to timeout');e.name='TimeoutError';throw e;},setup,'hi');
  assert.equal(slow.status,'timeout');assert.match(slow.reply,/took too long/);
});

// The app with a stand-in model server that answers /v1/systemone, and the Service's models (a decision model added).
function rig(){
  const calls=[],docs=new Map(),items=[];let model=null,done=0;
  global.fetch=async(url,{body})=>{const route=new URL(url).pathname,b=JSON.parse(body);calls.push({route,b});
    const out=route==='/v1/systemone'?{answers:Object.fromEntries(Object.keys(b.questions).map(k=>[k,answers[k]||{type:'noul',noul:0.9}])),usage:{input_tokens:180,output_tokens:0}}
      :route==='/apply-template'?{prompt:'p'}:route==='/tokenize'?{tokens:[1,2,3]}:{};
    return {ok:true,json:async()=>out};};
  const server={BASE:'http://model',extraFor:slot=>({id_slot:['main','api'].indexOf(slot)}),resetWarm(){},use:m=>{if(m.id!==model){model=m.id;done=0;}},
    status:()=>({ready:done>=2,next:done>=2?null:'x',done,steps:2,model}),step:async()=>{done++;return server.status();}};
  const sync={getDoc:async n=>docs.get(n)??null,setDoc:async(n,d)=>{docs.set(n,{data:structuredClone(d)});return '1';},addItem:async(l,d)=>{items.push(d);return items.length;}};
  const have=['granite-4.0-350m','laya-multilingual'],app=createApp({server,sync,available:()=>have});
  return {app,calls,items,have,warm:async()=>{for(let i=0;i<10&&!(await app.ready());i++)await app.warmStep({});}};
}
test('a Decide turn: answered by the decision model, logged with its probabilities; the text API points to /v1/systemone',async()=>{
  const r=rig();await r.app.saveSetup({...router,preset:'support-router',model:'laya-multilingual'});await r.warm();
  const t=await r.app.runTurn({source:'sms',input:'I was charged twice'});
  assert.equal(t.status,'ok');assert.equal(t.model,'laya-multilingual');assert.match(t.reply,/billing team, high priority/);
  assert.deepEqual(r.items.at(-1).probabilities.urgency,{low:0.1,medium:0.16,high:0.74});
  assert.equal(r.calls.filter(c=>c.route==='/v1/systemone').length,1,'one request for all the questions');
  const chat=await r.app.chatCompletion({messages:[{role:'user',content:'hi'}]},{});
  assert.equal(chat.status,400);assert.match(chat.body.error.message,/decision model.*\/v1\/systemone/);
});
test('/v1/systemone: the live setup\'s questions or the caller\'s own, checked against the model\'s limit',async()=>{
  const r=rig();
  const cold=await r.app.systemone({state:'x'},{});assert.match(cold.body.error.message,/writes text: use POST \/v1\/chat\/completions/,'Granite is live');
  await r.app.saveSetup({...router,preset:'support-router',model:'laya-multilingual'});
  const warming=await r.app.systemone({state:'hi'},{});assert.equal(warming.status,503);assert.equal(warming.headers['Retry-After'],'10');
  await r.warm();
  const live=await r.app.systemone({state:'I was charged twice'},{});
  assert.equal(live.status,200);assert.deepEqual(Object.keys(live.body.answers),['team','urgency']);assert.equal(live.body.model,'laya-multilingual');
  const own=await r.app.systemone({state:'can I talk to a person',questions:{human:{type:'noul',instructions:'Do they ask for a person?'}}},{});
  assert.equal(own.status,200);assert.equal(own.body.answers.human.noul,0.9);
  assert.equal(r.items.at(-1).setup,'custom (API)');assert.equal(r.items.at(-1).source,'api');
  const many=await r.app.systemone({state:'x',questions:{a:{type:'noul',instructions:'A?'},b:{type:'noul',instructions:'B?'},c:{type:'noul',instructions:'C?'}}},{});
  assert.equal(many.status,400);assert.match(many.body.error.message,/at most 2 questions/);
  for(const [body,re] of [[{},/state is required/],[{state:'x'.repeat(301)},/at most 300/],[{state:'x',questions:[]},/questions must be an object/],
    [{state:'x',questions:{a:{type:'guess',instructions:'A?'}}},/choice, yesno or score/]])
    assert.match((await r.app.systemone(body,{})).body.error.message,re);
});
test('the setup and the live model must be the same kind; a removed decision model falls back to another one, then the default',async()=>{
  const r=rig();await r.warm();
  const draft=await r.app.runTurn({source:'playground',input:'hi',draft:{...router,model:'laya-multilingual'}});
  assert.equal(draft.status,'invalid');assert.match(draft.error,/needs Laya multilingual.*Save & go live/);
  await r.app.saveSetup({...router,preset:'support-router',model:'laya-multilingual'});
  r.have.push('julia-1');r.have.splice(r.have.indexOf('laya-multilingual'),1);
  assert.equal((await r.app.getSetup()).model,'julia-1','another decision model');
  r.have.splice(r.have.indexOf('julia-1'),1);
  const s=await r.app.getSetup();
  assert.equal(s.preset,'superhero');assert.equal(s.model,'granite-4.0-350m');assert.match(s.problem,/no longer in this Service/);
});

test('the /v1/systemone Function needs the API key',async()=>{
  const stubPath=path.join(os.tmpdir(),`llm-decide-stub-${process.pid}.cjs`);
  fs.writeFileSync(stubPath,'module.exports=new Proxy({},{get:(_,k)=>globalThis.__llm[k]});');
  let asked=null;
  globalThis.__llm={appFor:()=>({systemone:async e=>{asked=e;return {status:200,headers:{},body:{answers:{}}};}}),envFor:()=>({}),
    apiAllowed:(c,e)=>e.request?.headers?.authorization==='Bearer tok',json:(body,status=200,headers={})=>({body,status,headers})};
  global.Runtime={getFunctions:()=>({llm:{path:stubPath}})};
  const f=path.join(__dirname,'../services/llm/functions/v1/systemone.js');delete require.cache[require.resolve(f)];
  const h=require(f).handler,run=e=>new Promise(ok=>h({},e,(err,res)=>ok(res)));
  assert.equal((await run({state:'hi'})).status,401);assert.equal(asked,null);
  const ok=await run({state:'hi',request:{headers:{authorization:'Bearer tok'}}});
  assert.equal(ok.status,200);assert.equal(asked.state,'hi');
  fs.rmSync(stubPath);
});
