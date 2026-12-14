const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs'),os=require('node:os');
const FN=path.join(__dirname,'../services/llm/functions');
// Stand-ins for the Twilio Functions globals (Runtime, Twilio.twiml) and the bundled app (lib/entry.cjs).
class TwiML{constructor(){this.steps=[];}message(attrs,text){this.steps.push({type:'message',attrs,text});}redirect(o,url){this.steps.push({type:'redirect',url});}
  gather(o){const g={type:'gather',o,said:[]};this.steps.push(g);return {say:t=>g.said.push(t)};}say(t){this.steps.push({type:'say',t});}pause(o){this.steps.push({type:'pause',...o});}hangup(){this.steps.push({type:'hangup'});}}
const stubPath=path.join(os.tmpdir(),`llm-stub-${process.pid}.cjs`);
const real=require('../services/llm/lib/entry.cjs');// the real listening settings and fillers
fs.writeFileSync(stubPath,'module.exports=new Proxy({},{get:(_,k)=>globalThis.__llm[k]});');
function stub({ready=true,turn={status:'ok',reply:'Thanks Maya! You requested a callback about my delivery. Is that right?'},warm={ready:true,done:7,steps:7}}={}){
  const calls={turns:[],warms:0,saved:null};
  const app={ready:async()=>ready,getSetup:async()=>({greeting:'When can we call you back?',name:'Callback'}),warmStep:async()=>{calls.warms++;return warm;},
    runTurn:async t=>{calls.turns.push(t);return turn;},saveSetup:async s=>{calls.saved=s;return {...s,version:2};},status:()=>({ready,done:3,steps:7}),
    chatCompletion:async()=>({status:200,headers:{},body:{object:'chat.completion'}}),models:()=>({object:'list',data:[]}),catalog:()=>[]};
  return {calls,mod:{appFor:()=>app,envFor:()=>({}),newConvo:()=>'c0ffee12',playgroundAllowed:(c,e)=>e.key==='secret',apiAllowed:(c,e)=>e.request?.headers?.authorization==='Bearer tok',
    json:(body,status=200,headers={})=>({json:body,status,headers}),syncToken:()=>'jwt',PRESETS:{},LIMITS:{},gatherOptions:real.gatherOptions,filler:real.filler}};
}
function handler(file,s){
  globalThis.__llm=s.mod;global.Runtime={getFunctions:()=>({llm:{path:stubPath}})};global.Twilio={twiml:{MessagingResponse:TwiML,VoiceResponse:TwiML}};
  const f=path.join(FN,file);delete require.cache[require.resolve(f)];return require(f).handler;
}
const run=(h,event,context={})=>new Promise((ok,no)=>{const r=h({DOMAIN_NAME:'x.twil.io',API_TOKEN:'tok',PHONE_NUMBER:'+15555550100',...context},event,(e,t)=>e?no(e):ok(t));if(r?.catch)r.catch(no);});

test('SMS: a ready model replies to the sender; the turn log gets the text and source only',async()=>{
  const s=stub(),t=await run(handler('sms.protected.js',s),{Body:' Maya here, call about my delivery ',From:'+16045550199',To:'+15555550100'});
  assert.deepEqual(s.calls.turns,[{source:'sms',input:'Maya here, call about my delivery'}],'no phone numbers reach the turn');
  assert.deepEqual(t.steps,[{type:'message',attrs:{to:'+16045550199',from:'+15555550100'},text:'Thanks Maya! You requested a callback about my delivery. Is that right?'}]);
});
test('SMS: a cold model runs one warm-up step and redirects back, carrying the message; it gives up politely',async()=>{
  const s=stub({ready:false}),t=await run(handler('sms.protected.js',s),{Body:'hi there',From:'+1604',To:'+1613'});
  assert.equal(s.calls.warms,1);assert.equal(t.steps[0].type,'redirect');
  const q=new URLSearchParams(t.steps[0].url.split('?')[1]);
  assert.deepEqual([q.get('n'),q.get('b'),q.get('f'),q.get('t')],['1','hi there','+1604','+1613']);
  // The redirected request carries only our query values: the reply still goes to the right person.
  const again=await run(handler('sms.protected.js',stub()),{n:'1',b:'hi there',f:'+1604',t:'+1613'});
  assert.deepEqual(again.steps[0].attrs,{to:'+1604',from:'+1613'});
  const gaveUp=await run(handler('sms.protected.js',stub({ready:false})),{n:'12',b:'hi',f:'+1604',t:'+1613'});
  assert.match(gaveUp.steps[0].text,/still warming up/);
});
test('Voice: cold calls warm up before the greeting; warm calls greet and listen, then reply and listen again',async()=>{
  const cold=await run(handler('voice.protected.js',stub({ready:false})),{});
  assert.match(cold.steps[0].t,/Warming up/);assert.equal(cold.steps[1].url,'/voice-warm?c=c0ffee12&n=0');
  const step=await run(handler('voice-warm.protected.js',stub({warm:{ready:false}})),{c:'c0ffee12',n:'3'});
  assert.deepEqual(step.steps.map(x=>x.type),['pause','redirect']);assert.equal(step.steps[1].url,'/voice-warm?c=c0ffee12&n=4');
  const done=await run(handler('voice-warm.protected.js',stub()),{c:'c0ffee12',n:'5'});
  assert.equal(done.steps[0].url,'/voice?c=c0ffee12');
  const greet=await run(handler('voice.protected.js',stub()),{c:'c0ffee12'});
  assert.equal(greet.steps[0].o.action,'/voice-turn?c=c0ffee12');assert.deepEqual(greet.steps[0].said,['When can we call you back?']);
  assert.equal(greet.steps[0].o.speechModel,'phone_call');assert.equal(greet.steps[0].o.enhanced,true);
  // What they said: acknowledged at once, then answered by /voice-answer.
  const ack=await run(handler('voice-turn.protected.js',stub()),{c:'c0ffee12',SpeechResult:'Call me about my delivery',From:'+1604',CallSid:'CA123'});
  assert.ok(['One sec.','Hmm, one moment.','Got it, thinking.'].includes(ack.steps[0].t));
  assert.equal(ack.steps[1].url,'/voice-answer?c=c0ffee12&q=Call+me+about+my+delivery');
  const s=stub(),turn=await run(handler('voice-answer.protected.js',s),{c:'c0ffee12',q:'Call me about my delivery'});
  assert.deepEqual(s.calls.turns,[{source:'voice',input:'Call me about my delivery',convo:'c0ffee12'}],'random conversation id only, no caller details');
  assert.deepEqual(turn.steps[0].said,['Thanks Maya! You requested a callback about my delivery. Is that right?']);assert.equal(turn.steps[0].o.action,'/voice-turn?c=c0ffee12');
  const silent=await run(handler('voice-turn.protected.js',stub()),{c:'c0ffee12',SpeechResult:''});
  assert.equal(silent.steps[0].url,'/voice?c=c0ffee12&again=1');
});
test('Voice: words spoken while this copy is still loading are answered once it is ready, not dropped',async()=>{
  const cold=await run(handler('voice-answer.protected.js',stub({turn:{status:'warming'}})),{c:'c0ffee12',q:'pizza please'});
  assert.equal(cold.steps[1].url,'/voice-warm?c=c0ffee12&n=0&q=pizza+please');
  const step=await run(handler('voice-warm.protected.js',stub({warm:{ready:false}})),{c:'c0ffee12',n:'0',q:'pizza please'});
  assert.equal(step.steps[1].url,'/voice-warm?c=c0ffee12&n=1&q=pizza+please');
  const ready=await run(handler('voice-warm.protected.js',stub()),{c:'c0ffee12',n:'2',q:'pizza please'});
  assert.equal(ready.steps[0].url,'/voice-answer?c=c0ffee12&q=pizza+please');
});
test('Keys: the setup, sync token and warm steps need the playground key; the API needs its bearer token',async()=>{
  assert.equal((await run(handler('config.js',stub()),{key:'wrong'})).status,401);
  const s=stub(),saved=await run(handler('config.js',s),{key:'secret',action:'save',setup:{system:'x'}});
  assert.equal(saved.status,200);assert.deepEqual(s.calls.saved,{system:'x'});assert.equal(saved.json.apiBase,'https://x.twil.io/v1');
  assert.ok(!JSON.stringify(saved.json).includes('tok'),'the API key never reaches the page');
  assert.equal((await run(handler('sync-token.js',stub()),{})).status,401);
  assert.equal((await run(handler('warm.js',stub()),{phase:'step'})).status,401);
  assert.equal((await run(handler('warm.js',stub()),{})).status,200,'status is public');
  assert.equal((await run(handler('v1/chat/completions.js',stub()),{messages:[]})).status,401);
  const ok=await run(handler('v1/chat/completions.js',stub()),{messages:[{role:'user',content:'hi'}],request:{headers:{authorization:'Bearer tok'}}});
  assert.equal(ok.status,200);assert.equal(ok.json.object,'chat.completion');
});
test('Playground run: unsaved edits go to the app; edits it refuses come back as 400',async()=>{
  const s=stub();await run(handler('playground-run.js',s),{key:'secret',text:'hi',setup:{system:'x'}});
  assert.deepEqual(s.calls.turns,[{source:'playground',input:'hi',draft:{system:'x'}}]);
  const bad=await run(handler('playground-run.js',stub({turn:{status:'invalid',error:'Example "hi": add the reply'}})),{key:'secret',text:'hi',setup:{}});
  assert.equal(bad.status,400);assert.match(bad.json.error,/add the reply/);
});
