const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {balancedRows,canonical}=require('../scripts/gen-game-training-v3.cjs');
const blindRows=require('../scripts/fixtures/granite-command-blind-v3.cjs');
const {prepare}=require('../scripts/prepare-game-training-v3.cjs');
const {finalCompletion}=require('../scripts/training-contract.cjs');
const {disagreements}=require('../scripts/review-command-disagreements.cjs');
const {score,choose}=require('../scripts/evaluate-training-checkpoints.cjs');
test('balanced training preserves original fixtures and isolates every reserved utterance and family',()=>{
  const {splits}=prepare(balancedRows(blindRows()));
  const original=fs.readFileSync('hf/game-training-v2.1/fresh.jsonl','utf8').trim().split('\n').map(JSON.parse);
  assert.deepEqual(splits.fresh,original);assert.equal(splits.blind.length,100);
  const families=new Map(),inputs=new Set(),reserved=new Set([...splits.fresh,...splits.blind].map(r=>r.task+'|'+canonical(finalCompletion(r).input.at(-1).content)));
  for(const [split,rows]of Object.entries(splits))for(const row of rows){
    if(families.has(row.family))assert.equal(families.get(row.family),split);families.set(row.family,split);
    const key=row.task+'|'+JSON.stringify(finalCompletion(row).input);assert.equal(inputs.has(key),false);inputs.add(key);
    if(split==='train')assert.equal(reserved.has(row.task+'|'+canonical(finalCompletion(row).input.at(-1).content)),false);
  }
  const tank=splits.train.filter(r=>r.task==='tanks-commands'),count=name=>tank.filter(r=>r.gold.name===name).length;
  assert.ok(count('new_match')>=50);assert.ok(count('not_a_command')>=50);assert.ok(count('ask_player')>=20);
  assert.ok(count('fire')/count('new_match')<5);
  const familiesWithPlaceAndAdjust=new Map();
  for(const r of splits.train.filter(r=>r.family.startsWith('v3:machine-contrast:'))){const names=familiesWithPlaceAndAdjust.get(r.family)||new Set();names.add(r.gold.name);familiesWithPlaceAndAdjust.set(r.family,names);}
  assert.ok([...familiesWithPlaceAndAdjust.values()].every(names=>names.has('place')&&names.has('adjust')));
  // Shared chat prompts may deduplicate into another family; retain at least sixteen full three-way contrasts.
  assert.ok([...familiesWithPlaceAndAdjust.values()].filter(names=>names.has('not_a_command')).length>=16);
});
test('checkpoint selection excludes reserved tests and breaks equal accuracy toward earlier clean checkpoints',()=>{
  assert.throws(()=>score({rows:[{split:'blind'}]}),/validation only/);
  const candidates=[{epoch:1,score:{count:10,errors:0,semantic:9,strict:9,falseExecution:0,wrongEffect:0}},
    {epoch:2,score:{count:10,errors:0,semantic:9,strict:9,falseExecution:0,wrongEffect:0}},
    {epoch:3,score:{count:10,errors:1,semantic:10,strict:10,falseExecution:0,wrongEffect:0}}];
  assert.equal(choose(candidates).epoch,1);
});
test('disagreement queue compares exact context and never invents reviewed labels',()=>{
  const report=call=>({sources:{fixture:'hash'},decoding:{seed:350},rows:[{fixtureSha256:'same',task:'machine-commands',call}]});
  const a=report({name:'adjust',arguments:{part:'fan',direction:'up',distance:null}});
  const b=report({name:'adjust',arguments:{part:'fan',direction:'up',distance:1}});
  assert.equal(disagreements(a,b).length,0);
  b.rows[0].call={name:'run',arguments:{}};
  assert.equal(disagreements(a,b)[0].reviewedLabel,null);
  b.rows[0].fixtureSha256='different';assert.throws(()=>disagreements(a,b),/context mismatch/);
});
