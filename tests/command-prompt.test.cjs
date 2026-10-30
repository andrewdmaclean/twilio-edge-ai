const test=require('node:test');
const assert=require('node:assert/strict');
const {buildCommandPrompt}=require('../scripts/command-prompt.cjs');
const {previews}=require('../assets/ui/state');
const {check}=require('../games/shared/commands');
test('machine model sees fixed, placed and available parts and the actual goal',()=>{
  const s=structuredClone(previews.machine);s.parts.push({part:'fan',x:3,y:4});s.bin=s.bin.filter(p=>p!=='fan');
  const p=buildCommandPrompt('machine','Move the fan left',s);
  assert.equal(p.board.fixed.length,3);assert.equal(p.board.placed[0].part,'fan');assert.equal(p.board.available.includes('fan'),false);
  assert.ok(p.tools.some(t=>t.function.name==='adjust'));assert.match(p.messages.at(-2).content,/Current authoritative board/);
});
test('optional one-cell adjustment is accepted while invalid optional arguments are rejected',()=>{
  const {tools}=buildCommandPrompt('machine','Move the fan left',previews.machine);
  const call=distance=>({name:'adjust',arguments:{part:'fan',direction:'left',distance}});
  assert.equal(check(call(undefined),tools).kind,'call');assert.equal(check(call(1),tools).kind,'call');
  assert.equal(check(call(7),tools).kind,'ask');assert.equal(check(call('2'),tools).kind,'ask');
});
