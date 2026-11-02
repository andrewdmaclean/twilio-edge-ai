const test=require('node:test'),assert=require('node:assert/strict');
const {createEngine}=require('../runtime/twilio/engine.cjs');
test('engine plans load, start and one warm step per chunk, and maps slots and adapters per request',()=>{
  const e=createEngine({slots:['triage','extract'],warm:[['triage',150],['extract',150],['extract',300]],adapters:['triage-lora','extract-lora']});
  const s=e.status();
  assert.equal(s.steps,6);assert.equal(s.ready,false);assert.equal(s.next,'load0');
  assert.deepEqual(e.extraFor('extract',1),{lora:[{id:0,scale:0},{id:1,scale:1}],id_slot:1});
  assert.deepEqual(createEngine().extraFor('main'),{id_slot:0},'base model: no LoRA field');
});
