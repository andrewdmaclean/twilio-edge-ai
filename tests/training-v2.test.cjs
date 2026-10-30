const test=require('node:test');
const assert=require('node:assert/strict');
const {commandRows,opponentRows,puzzleRows}=require('../scripts/gen-game-training-v2.cjs');
const {prepare}=require('../scripts/prepare-game-training-v2.cjs');
const {VERSION,finalCompletion,boardContext}=require('../scripts/training-contract.cjs');
const {buildCommandPrompt}=require('../scripts/command-prompt.cjs');
const {buildOpponentPrompt,validateOpponentPlan}=require('../scripts/opponent-prompt.cjs');
const {apply}=require('../scripts/preview-game.cjs');
const {simulate}=require('../games/machine/physics');
const {resolveShot,resolveMove}=require('../games/tanks/match');
const {previews,validateSnapshot}=require('../assets/ui/state');
const {commandMetrics,opponentMetrics}=require('../scripts/eval-game-training-v2.cjs');
const {verifyPuzzle}=require('../scripts/verified-puzzle.cjs');
const generated=commandRows(),{splits}=prepare(generated);

test('v2 preserves full prompt context, final completion and family/input isolation',()=>{
  const families=new Map(),inputs=new Set();
  for(const [split,rows]of Object.entries(splits))for(const row of rows){
    assert.equal(row.version,VERSION);
    if(families.has(row.family))assert.equal(families.get(row.family),split);families.set(row.family,split);
    const {input,target}=finalCompletion(row),key=row.task+'|'+JSON.stringify(input);
    assert.equal(inputs.has(key),false);inputs.add(key);
    assert.deepEqual(JSON.parse(target.match(/<tool_call>\s*([\s\S]*?)\s*<\/tool_call>/)[1]),row.gold);
    assert.deepEqual(buildCommandPrompt(row.state.game,input.at(-1).content,row.state,{version:VERSION}).messages,input);
  }
  const pronouns=splits.train.filter(r=>finalCompletion(r).input.at(-1).content==='move it down');
  assert.ok(pronouns.some(r=>r.gold.arguments.part==='fan'));
  assert.ok(pronouns.some(r=>r.gold.arguments.part==='candle'));
  assert.throws(()=>prepare([{...generated[0],split:'train'},{...generated[0],split:'test'}]),/Family crosses/);
  const demo={messages:[{role:'system',content:'S'},{role:'user',content:'example'},{role:'assistant',content:'demo'},{role:'user',content:'final'},{role:'assistant',content:'target'}]};
  assert.equal(finalCompletion(demo).input.length,4);assert.equal(finalCompletion(demo).target,'target');
});
test('prepared command training covers every tool, missing slots, default distance and rejected actions',()=>{
  for(const [game,names]of Object.entries({tanks:['fire','move','new_match','ask_player','not_a_command'],machine:['place','adjust','remove','run','ask_player','not_a_command']})){
    const rows=splits.train.filter(r=>r.task===game+'-commands');
    for(const name of names)assert.ok(rows.some(r=>r.gold.name===name),game+':'+name);
    for(const name of names.filter(n=>!['run','new_match','ask_player','not_a_command'].includes(n)))assert.ok(rows.some(r=>r.gold.name===name&&Object.values(r.gold.arguments).some(v=>v===null)),name+' missing slots');
  }
  const adjust=splits.train.filter(r=>r.gold.name==='adjust');
  assert.ok(adjust.some(r=>r.gold.arguments.distance===null&&r.expectedApplied));
  assert.ok(adjust.some(r=>r.gold.arguments.distance===7&&!r.expectedApplied));
  assert.ok(adjust.some(r=>r.gold.arguments.part==='ball'&&!r.expectedApplied));
});
test('explicit fixedCount is shared by state validation, prompt context and every edit action',()=>{
  const s={...structuredClone(previews.machine),fixedCount:2,parts:[{part:'ball',x:3,y:1},{part:'bucket',x:9,y:10},{part:'fan',x:3,y:4}]};
  assert.equal(validateSnapshot(s),true);assert.equal(boardContext(s).fixed.length,2);assert.equal(boardContext(s).placed[0].part,'fan');
  for(const call of [{name:'adjust',arguments:{part:'fan',direction:'right'}},{name:'place',arguments:{part:'fan',relation:'above',anchor:'bucket'}},{name:'remove',arguments:{part:'fan'}}]){
    const movable={...s,bin:[]};assert.equal(apply(movable,call).applied,true);
  }
  assert.equal(apply(s,{name:'remove',arguments:{part:'bucket'}}).applied,false);
  assert.equal(validateSnapshot({...s,fixedCount:4}),false);
  assert.equal(boardContext({...s,fixedCount:undefined}).fixed.length,3);
});
test('offline TWILL targets use current observations and reproducible real match results',()=>{
  const rows=opponentRows();
  assert.ok(rows.some(r=>r.gold.name==='move'));assert.ok(rows.some(r=>r.state.opponentHistory?.at(-1)?.call.name==='move'&&r.gold.name==='fire'));
  assert.ok(rows.some(r=>r.state.players[1].health<=35));
  for(const row of rows){
    assert.equal(validateOpponentPlan(row.gold,row.state),true);
    assert.deepEqual(finalCompletion(row).input,buildOpponentPrompt(row.state).messages);
    const result=row.gold.name==='fire'?resolveShot(row.state,1,row.gold.arguments):resolveMove(row.state,1,row.gold.arguments);
    assert.deepEqual(row.observedResult,row.gold.name==='fire'?result.state.lastShots[1]:{x:result.state.players[1].x});
    assert.equal(opponentMetrics(row,row.gold).replyHasOutcomeClaim,false);
  }
});
test('every retained puzzle fails initially and has an executable inventory-safe winning witness',()=>{
  const rows=puzzleRows();assert.ok(rows.length>0);
  for(const row of rows){
    assert.equal(row.gold.goal,previews.machine.goal);assert.equal(validateSnapshot(row.state),true);
    assert.equal(simulate(row.state.parts).won,false);
    let s=row.state;for(const call of row.witness){const result=apply(s,call);assert.equal(result.applied,true);s=result.state;}
    assert.equal(simulate(s.parts).won,true);
    assert.deepEqual(s.parts.slice(0,s.fixedCount),row.state.parts);
    assert.equal(verifyPuzzle(row.gold,row.witness).valid,true);
  }
  const row=rows[0];
  assert.equal(verifyPuzzle({...row.gold,goal:'Light all candles'},row.witness).valid,false);
  assert.equal(verifyPuzzle(row.gold,[{name:'adjust',arguments:{part:'ball',direction:'right'}}]).valid,false);
  assert.equal(verifyPuzzle(row.gold,[]).valid,false);
});
test('evaluation separates strict/default-equivalent calls and rejects false execution',()=>{
  const row=generated.find(r=>r.gold.name==='adjust'&&r.gold.arguments.distance===null&&r.expectedApplied);
  const actual=structuredClone(row.gold);actual.arguments.distance=1;
  const metrics=commandMetrics(row,{call:actual,validation:{kind:'call'}});
  assert.equal(metrics.strict,false);assert.equal(metrics.defaultEquivalent,true);assert.equal(metrics.gameOutcomeEqual,true);
  const negative=generated.find(r=>r.gold.name==='not_a_command'&&r.state.game==='machine');
  assert.equal(commandMetrics(negative,{call:{name:'run',arguments:{}},validation:{kind:'call'}}).falseExecution,true);
});
