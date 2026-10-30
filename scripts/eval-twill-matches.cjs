// Whole matches through the real playTurn() loop: scripted player vs the actual TWILL model.
// Match seeds use their own prefix, so no match here appears in TWILL training data.
const fs=require('node:fs');
const {previews}=require('../assets/ui/state');
const {playTurn}=require('./play-turn.cjs');
const {newTerrain,terrainAt}=require('../games/tanks/match');
const {createModel}=require('./preview-model.cjs');
const {opponentPrompt}=require('./opponent-prompt.cjs');
const {playerShot,rng}=require('./gen-twill-training-v4.cjs');
const {replyProblems}=require('./twill-metrics.cjs');
function start(n){
  const r=rng('twill-match-eval:'+n),s=structuredClone(previews.tanks);s.terrain=newTerrain();s.wind=Math.round(r()*10-5);
  s.players[0].x=60+Math.floor(r()*240);s.players[1].x=520+Math.floor(r()*320);s.players.forEach(p=>{p.y=terrainAt(s.terrain,p.x)-18;});
  return {s,r,skill:[3,6,10][n%3]};
}
async function match(n,model,maxTurns=20){
  let {s,r,skill}=start(n);const turns=[];
  const wrapped={async opponent(state){
    const observation=opponentPrompt(state).observation,out=await model.opponent(state);
    turns.push({observation,call:out.call,reply:out.reply,problems:replyProblems({...out.call,reply:out.reply},observation)});return out;}};
  for(let t=0;t<maxTurns&&!s.winner;t++){
    const out=await playTurn({state:s,call:playerShot(s,skill,r),model:wrapped,publish:()=>{},wait:async()=>{},now:()=>0});
    if(out.opponent?.error){turns.push({error:out.opponent.error});}
    if(out.opponent?.call?.name==='fire')turns.at(-1).damage=out.state.lastShots[1].damage;
    s=out.state;delete s.motion;
  }
  return {match:n,winner:s.winner||'none',rounds:s.round,health:s.players.map(p=>p.health),turns};
}
function summarize(matches){
  const turns=matches.flatMap(m=>m.turns),ok=turns.filter(t=>!t.error),fires=ok.filter(t=>t.call.name==='fire');
  return {matches:matches.length,twillWins:matches.filter(m=>m.winner==='opponent').length,playerWins:matches.filter(m=>m.winner==='you').length,
    unfinished:matches.filter(m=>m.winner==='none').length,turns:turns.length,errors:turns.length-ok.length,
    fires:fires.length,moves:ok.length-fires.length,hits:fires.filter(t=>t.damage>=35).length,damagingShots:fires.filter(t=>t.damage>0).length,
    damageDealt:fires.reduce((a,t)=>a+(t.damage||0),0),replyProblems:ok.filter(t=>t.problems.length).length,
    distinctReplies:new Set(ok.map(t=>t.reply)).size};
}
async function main(){
  const a=process.argv.slice(2),get=(k,d)=>{const i=a.indexOf('--'+k);return i<0?d:a[i+1];};
  const report=get('report');if(!report||fs.existsSync(report))throw Error('Supply a new --report');
  const model=createModel({runtime:get('runtime'),loraPath:get('lora'),opponentPrompt:get('prompt','legacy'),context:2048,gpuLayers:Number(get('gpu-layers','99')),logPath:report+'.server.log'});
  const matches=[],save=()=>fs.writeFileSync(report,JSON.stringify({createdAt:new Date().toISOString(),model:model.metadata,summary:summarize(matches),matches},null,2)+'\n');
  try{for(let n=0;n<Number(get('matches','20'));n++){matches.push(await match(n,model));save();console.log(JSON.stringify(summarize(matches)));}}
  finally{save();model.close();}
}
if(require.main===module)main().catch(e=>{console.error(e);process.exitCode=1;});
module.exports={summarize,start};
