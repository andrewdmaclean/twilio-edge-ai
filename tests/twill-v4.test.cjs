const test=require('node:test'),assert=require('node:assert/strict');
const {twillRows,LINES}=require('../scripts/gen-twill-training-v4.cjs');
const {prepare}=require('../scripts/prepare-twill-training-v4.cjs');
const {buildOpponentPrompt,validateOpponentPlan}=require('../scripts/opponent-prompt.cjs');
const {finalCompletion}=require('../scripts/training-contract.cjs');
const {replyProblems}=require('../scripts/twill-metrics.cjs');
const {createGameModel}=require('../scripts/game-model.cjs');
const {score,choose}=require('../scripts/evaluate-twill-checkpoints.cjs');
test('TWILL rows replay the runtime prompt, are legal, and keep families inside one split',async()=>{
  const rows=await twillRows(24),splits=prepare(rows);
  assert.ok(rows.some(r=>r.gold.name==='move')&&rows.some(r=>r.gold.name==='fire'));
  for(const r of rows){
    assert.deepEqual(finalCompletion(r).input,buildOpponentPrompt(r.state).messages);
    assert.equal(validateOpponentPlan(r.gold,r.state),true);
    assert.deepEqual(JSON.parse(finalCompletion(r).target),r.gold);
  }
  const owner=new Map();for(const [split,list]of Object.entries(splits))for(const r of list){if(owner.has(r.family))assert.equal(owner.get(r.family),split);owner.set(r.family,split);}
});
test('every TWILL line fits the reply grammar and ten-word limit',()=>{
  for(const line of Object.values(LINES).flat()){assert.match(line,/^[a-zA-Z0-9 .,!?'-]{4,80}$/);assert.ok(line.split(/\s+/).length<=10,line);}
});
test('reply checks catch lines that contradict the action',()=>{
  const o={yourX:700,targetX:200,lastShot:{angle:45,power:60,miss:-40,damage:0,shooterX:700,targetX:200}};
  assert.ok(replyProblems({name:'move',arguments:{direction:'left',distance:30},reply:'A quick shift to the right.'},o).includes('wrong-direction'));
  assert.ok(replyProblems({name:'fire',arguments:{angle:45,power:66},reply:'A softer shot this time.'},o).includes('says-less-gives-more'));
  assert.ok(replyProblems({name:'move',arguments:{direction:'right',distance:30},reply:'You are now at your new position.'},o).includes('claims-completed-move'));
  assert.deepEqual(replyProblems({name:'fire',arguments:{angle:45,power:66},reply:'A little more power this time.'},o),[]);
});
test('TWILL_LORA loads only on TWILL; the command adapter stays on commands',()=>{
  const made=[];const factory=o=>{made.push(o);return{name:'m',metadata:{},close(){}};};
  createGameModel({factory,commands:{loraPath:'commands.gguf'},opponent:{loraPath:'twill.gguf'}});
  assert.equal(made[0].loraPath,'commands.gguf');assert.equal(made[1].loraPath,'twill.gguf');
});
test('TWILL checkpoint choice uses validation only and prefers earlier epochs on ties',()=>{
  assert.throws(()=>score({rows:[{split:'test'}]}),/validation only/);
  const s={count:5,errors:0,actionType:4,replyConsistent:5,exact:2};
  assert.equal(choose([{epoch:2,score:s},{epoch:1,score:s},{epoch:3,score:{...s,errors:1,actionType:5}}]).epoch,1);
});
