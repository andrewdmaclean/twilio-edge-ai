const test=require('node:test');
const assert=require('node:assert/strict');
const {buildOpponentPrompt,validateOpponentPlan,failedShots}=require('../scripts/opponent-prompt.cjs');
const {previews}=require('../assets/ui/state');
test('TWILL receives observations and real history without future-shot simulation',()=>{
  const state=structuredClone(previews.tanks);
  state.lastShots=[null,{angle:40,power:55,miss:-80,damage:0}];
  const prompt=buildOpponentPrompt(state);
  assert.equal(prompt.observation.targetDistance,555);assert.equal(prompt.observation.targetDirection,'left');assert.deepEqual(prompt.observation.lastShot,state.lastShots[1]);assert.deepEqual(prompt.observation.recentActions,[]);
  state.terrain=Array(181).fill(380);
  assert.deepEqual(buildOpponentPrompt(state),prompt,'Hidden terrain calculations must not select or constrain a shot');
  assert.equal(prompt.observation.options,undefined);
  assert.equal(prompt.observation.predictedMiss,undefined);
});
test('opponent output grammar allows the entire legal shot range',()=>{
  const {grammar}=buildOpponentPrompt(previews.tanks),lines=grammar.split('\n');
  const values=line=>[...line.matchAll(/"(\d+)"/g)].map(m=>Number(m[1]));
  assert.deepEqual(values(lines.find(l=>l.startsWith('angle ::='))),Array.from({length:91},(_,i)=>i));
  assert.deepEqual(values(lines.find(l=>l.startsWith('power ::='))),Array.from({length:101},(_,i)=>i));
});

test('only observed failed shot pairs are excluded at unchanged positions',()=>{
  const state=structuredClone(previews.tanks);
  state.lastShots=[null,{angle:45,power:75,damage:0,miss:100,shooterX:725,targetX:170,wind:3}];
  const fire=power=>({name:'fire',arguments:{angle:45,power},reply:'Trying a new approach!'});
  assert.equal(validateOpponentPlan(fire(75),state),false);
  assert.equal(validateOpponentPlan(fire(70),state),true);
  assert.deepEqual(failedShots(state),[{angle:45,power:75}]);
  const branch=buildOpponentPrompt(state).grammar.split('\n').find(l=>l.startsWith('shot45 ::='));
  assert.doesNotMatch(branch,/(?<!\\)"75"/);
  state.players[1].x=695;assert.equal(validateOpponentPlan(fire(75),state),true);
});
test('movement is available to the model with legal bounds and no fabricated action',()=>{
  assert.equal(validateOpponentPlan({name:'move',arguments:{direction:'left',distance:30},reply:'Changing my view!'},previews.tanks),true);
  assert.equal(validateOpponentPlan({name:'move',arguments:{direction:'right',distance:101},reply:'Changing my view!'},previews.tanks),false);
  const s=structuredClone(previews.tanks);s.players[1].x=850;s.players[0].x=770;
  assert.equal(buildOpponentPrompt(s).grammar.split('\n')[0],'root ::= fire');
});
