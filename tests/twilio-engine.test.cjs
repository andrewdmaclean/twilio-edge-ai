const test=require('node:test'),assert=require('node:assert/strict');
const {createEngine}=require('../runtime/twilio/engine.cjs');
test('engine plans load, start and one warm step per chunk, and maps slots and adapters per request',()=>{
  const e=createEngine({slots:['triage','extract'],warm:[['triage',150],['extract',150],['extract',300]],adapters:['triage-lora','extract-lora']});
  const s=e.status();
  assert.equal(s.steps,6);assert.equal(s.ready,false);assert.equal(s.next,'load0');
  assert.deepEqual(e.extraFor('extract',1),{lora:[{id:0,scale:0},{id:1,scale:1}],id_slot:1});
  assert.deepEqual(createEngine().extraFor('main'),{id_slot:0},'base model: no LoRA field');
});
test('engine switches models: a different model id deletes the old model files and starts again from load 0',()=>{
  const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'engine-'));
  fs.mkdirSync(path.join(dir,'llama'));fs.writeFileSync(path.join(dir,'llama/llama-server'),'');
  const e=createEngine({slots:['main','api'],dir});
  e.use({id:'granite',warm:[['main',150],['main',300]]});
  assert.equal(fs.readFileSync(path.join(dir,'model.id'),'utf8'),'granite');
  fs.writeFileSync(path.join(dir,'model.gguf'),'weights');
  let s=e.status();assert.equal(s.next,'start');assert.equal(s.steps,5);assert.equal(s.model,'granite');
  e.use({id:'granite',warm:[['main',150],['main',300]]});
  assert.ok(fs.existsSync(path.join(dir,'model.gguf')),'same model: files kept');
  e.use({id:'smollm',warm:[['main',300]]});
  s=e.status();assert.equal(s.next,'load0');assert.equal(s.steps,4);assert.equal(s.model,'smollm');
  assert.ok(!fs.existsSync(path.join(dir,'model.gguf')),'old model deleted');
  assert.ok(fs.existsSync(path.join(dir,'llama/llama-server')),'llama.cpp kept');
  fs.rmSync(dir,{recursive:true});
});
