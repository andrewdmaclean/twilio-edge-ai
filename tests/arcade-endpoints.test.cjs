const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs'),os=require('node:os');
const FN=path.join(__dirname,'../services/arcade/functions');
// Stand-ins for the Twilio Functions globals: Runtime (function paths) and Twilio.twiml.VoiceResponse.
class VoiceResponse{constructor(){this.steps=[];}gather(o){const g={type:'gather',o,said:[]};this.steps.push(g);return {say:t=>g.said.push(t)};}redirect(o,url){this.steps.push({type:'redirect',url});}say(t){this.steps.push({type:'say',t});}}
const stubPath=path.join(os.tmpdir(),`arcade-game-stub-${process.pid}.cjs`);
fs.writeFileSync(stubPath,'module.exports=new Proxy({},{get:(_,k)=>globalThis.__gameStub[k]});');
function handler(name,stub){
  globalThis.__gameStub=stub;global.Runtime={getFunctions:()=>({game:{path:stubPath}})};global.Twilio={twiml:{VoiceResponse}};
  const file=path.join(FN,name);delete require.cache[require.resolve(file)];return require(file).handler;
}
const run=(h,event)=>new Promise((ok,no)=>{const r=h({ACCOUNT_SID:'AC1',AUTH_TOKEN:'t',SYNC_SERVICE_SID:'IS1'},event,(e,t)=>e?no(e):ok(t));if(r?.catch)r.catch(no);});
// The bundle exports one module per game ({ tanks, machine }); each stub game records its own moves.
function stub(over={}){
  const calls={moves:[]};
  const game=g=>({HINTS:g==='tanks'?'fire':'ramp',GREETING:g==='tanks'?'Tiny Tanks!':'The Incredible Machine!',
    playerMove:async(sync,text)=>{calls.moves.push([text,g]);return {reply:'',call:{name:'fire'}};},spokenLine:r=>'line for '+r.call.name});
  return {calls,createSync:()=>({}),choose:async(sync,g)=>{calls.chosen=[...(calls.chosen||[]),g];},tanks:game('tanks'),machine:game('machine'),...over};
}
test('/arcade asks for 1 or 2, and loops back on silence',async()=>{
  const t=await run(handler('arcade.protected.js',stub()),{});
  assert.equal(t.steps[0].type,'gather');assert.equal(t.steps[0].o.input,'dtmf');assert.equal(t.steps[0].o.action,'/arcade');
  assert.match(t.steps[0].said[0],/Press 1 for Tiny Tanks, or 2 for The Incredible Machine/);
  assert.deepEqual(t.steps[1],{type:'redirect',url:'/arcade'});
});
test('pressing 1 or 2 records the choice for open screens and moves the call; other keys ask again',async()=>{
  for(const [digit,game] of [['1','tanks'],['2','machine']]){
    const s=stub(),t=await run(handler('arcade.protected.js',s),{Digits:digit});
    assert.deepEqual(s.calls.chosen,[game]);assert.deepEqual(t.steps,[{type:'redirect',url:'/'+game}]);
  }
  const s=stub(),t=await run(handler('arcade.protected.js',s),{Digits:'7'});
  assert.equal(s.calls.chosen,undefined);assert.equal(t.steps[0].type,'gather');
  const down=stub({choose:async()=>{throw new Error('Sync down');}}),t2=await run(handler('arcade.protected.js',down),{Digits:'1'});
  assert.deepEqual(t2.steps,[{type:'redirect',url:'/tanks'}],'the call still works if Sync fails');
});
test('/tanks and /machine greet and listen; their moves go to their own game',async()=>{
  for(const game of ['tanks','machine']){
    const t=await run(handler(game+'.protected.js',stub()),{});
    assert.equal(t.steps[0].o.input,'speech');assert.equal(t.steps[0].o.action,'/move-'+game);assert.equal(t.steps[0].o.hints,game==='tanks'?'fire':'ramp');
    const s=stub(),m=await run(handler('move-'+game+'.protected.js',s),{SpeechResult:' Fire at 45 power 70 '});
    assert.deepEqual(s.calls.moves,[['Fire at 45 power 70',game]]);
    assert.equal(m.steps[0].o.action,'/move-'+game);assert.deepEqual(m.steps[0].said,['line for fire']);
  }
  const s=stub(),m=await run(handler('move-tanks.protected.js',s),{SpeechResult:''});
  assert.deepEqual(s.calls.moves,[]);assert.match(m.steps[0].said[0],/did not catch that/);
});
test('the deployed bundle has two separate games plus the shared model warm-up',()=>{
  const {bundle}=require('../services/arcade/bundle.cjs'),out=path.join(os.tmpdir(),`arcade-bundle-${process.pid}.js`);
  fs.writeFileSync(out,bundle(path.join(__dirname,'../services/arcade/lib/arcade.cjs')));
  const g=require(out);
  for(const k of ['createSync','syncToken','warmStep','status','choose'])assert.equal(typeof g[k],'function',k);
  for(const game of ['tanks','machine']){
    for(const k of ['playerMove','spokenLine','room','prompt'])assert.equal(typeof g[game][k],'function',game+'.'+k);
    assert.ok(g[game].HINTS&&g[game].GREETING,game);assert.equal(g[game].game,game);
  }
  assert.notEqual(g.tanks.GREETING,g.machine.GREETING);
});
