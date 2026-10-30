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
function stub(over={}){
  const calls={selected:[],moves:[]};
  return {calls,createSync:()=>({}),selectGame:async(sync,g)=>{calls.selected.push(g);},HINTS:{tanks:'fire',machine:'ramp'},GREETING:{tanks:'Tiny Tanks!',machine:'The Incredible Machine!'},
    playerMove:async(sync,text,g)=>{calls.moves.push([text,g]);return {reply:'',call:{name:'fire'}};},spokenLine:r=>'line for '+r.call.name,...over};
}
test('/arcade asks for 1 or 2, and loops back on silence',async()=>{
  const t=await run(handler('arcade.protected.js',stub()),{});
  assert.equal(t.steps[0].type,'gather');assert.equal(t.steps[0].o.input,'dtmf');assert.equal(t.steps[0].o.action,'/arcade');
  assert.match(t.steps[0].said[0],/Press 1 for Tiny Tanks, or 2 for The Incredible Machine/);
  assert.deepEqual(t.steps[1],{type:'redirect',url:'/arcade'});
});
test('pressing 1 or 2 tells the screens (Sync) and moves the call to that game',async()=>{
  for(const [digit,game] of [['1','tanks'],['2','machine']]){
    const s=stub(),t=await run(handler('arcade.protected.js',s),{Digits:digit});
    assert.deepEqual(s.calls.selected,[game]);assert.deepEqual(t.steps,[{type:'redirect',url:'/'+game}]);
  }
  const s=stub(),t=await run(handler('arcade.protected.js',s),{Digits:'7'});
  assert.deepEqual(s.calls.selected,[],'other keys re-prompt');assert.equal(t.steps[0].type,'gather');
  const failing=stub({selectGame:async()=>{throw new Error('Sync down');}}),t2=await run(handler('arcade.protected.js',failing),{Digits:'2'});
  assert.deepEqual(t2.steps,[{type:'redirect',url:'/machine'}],'the call still works if Sync fails');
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
test('the deployed game bundle exports everything the endpoints use',()=>{
  const {bundle}=require('../services/arcade/bundle.cjs'),out=path.join(os.tmpdir(),`arcade-bundle-${process.pid}.js`);
  fs.writeFileSync(out,bundle(path.join(__dirname,'../services/arcade/lib/hosted.cjs')));
  const g=require(out);
  for(const k of ['createSync','selectGame','playerMove','spokenLine','syncToken','warmStep','status'])assert.equal(typeof g[k],'function',k);
  for(const game of ['tanks','machine'])assert.ok(g.HINTS[game]&&g.GREETING[game],game);
});
