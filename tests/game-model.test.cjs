const test=require('node:test'),assert=require('node:assert/strict');
const {createGameModel}=require('../scripts/game-model.cjs');
const {previews}=require('../assets/ui/state');
test('player command adapter is isolated from TWILL and both identities are reported',async()=>{
  const instances=[];
  const factory=options=>{const model={options,name:'model-'+instances.length,calls:[],metadata:{management:'managed',adapter:{status:options.loraPath?'loaded':'none'}},infer:async()=>{model.calls.push('command');return 'command';},opponent:async()=>{model.calls.push('opponent');return 'opponent';},close(){model.calls.push('close');}};instances.push(model);return model;};
  const model=createGameModel({factory,commands:{loraPath:'commands.gguf',promptVersion:'phone-arcade-v2'}});
  assert.equal(instances.length,2);assert.equal(instances[1].options.loraPath,false);
  assert.equal(await model.infer('tanks','fire',previews.tanks),'command');
  assert.equal(await model.opponent(previews.tanks),'opponent');
  assert.deepEqual(instances[0].calls,['command']);assert.deepEqual(instances[1].calls,['opponent']);
  assert.equal(model.metadata.adapter.status,'loaded');assert.equal(model.metadata.opponent.adapter.status,'none');
  assert.equal(model.metadata.opponent.name,'TWILL');assert.equal(model.metadata.opponent.route,'separate-model');
  model.close();assert.equal(instances[0].calls.at(-1),'close');assert.equal(instances[1].calls.at(-1),'close');
});
test('base-only preview can share one server and preserves unknown external identity',()=>{
  let count=0;
  const model=createGameModel({commands:{loraPath:false},factory:()=>{count++;return{name:'external',metadata:{management:'external',adapter:{status:'unknown'}},close(){}};}});
  assert.equal(count,1);assert.equal(model.metadata.opponent.adapter.status,'unknown');model.close();
});
test('TWILL is the canonical initial opponent name and prompt identity',()=>{
  assert.equal(previews.tanks.players[1].name,'TWILL');
  const prompt=require('../scripts/opponent-prompt.cjs').buildOpponentPrompt(previews.tanks);
  assert.match(prompt.messages[0].content,/You are TWILL/);
});
test('puzzle designer starts lazily on its own adapter, separate from commands and TWILL',async()=>{
  const instances=[];
  const factory=options=>{const m={options,metadata:{adapter:{status:options.loraPath?'loaded':'none'}},complete:async()=>'not a puzzle',close(){m.closed=true;}};instances.push(m);return m;};
  const model=createGameModel({factory,commands:{loraPath:'commands.gguf'},designer:{loraPath:'designer.gguf'}});
  assert.equal(instances.length,2);assert.equal(model.metadata.designer.status,'not started');
  const out=await model.designPuzzle(2);
  assert.equal(instances.length,3);assert.equal(instances[2].options.loraPath,'designer.gguf');
  assert.equal(out.puzzle,null);assert.equal(out.tries.length,3);
  await model.designPuzzle(3);assert.equal(instances.length,3);
  model.close();assert.equal(instances[2].closed,true);
});
test('designer attempts come from DESIGNER_ATTEMPTS',async()=>{
  const factory=()=>({metadata:{},complete:async()=>'nope',close(){}});
  process.env.DESIGNER_ATTEMPTS='5';
  try {const out=await createGameModel({factory}).designPuzzle(2);assert.equal(out.tries.length,5);assert.equal(out.attempts,5);}
  finally {delete process.env.DESIGNER_ATTEMPTS;}
});
