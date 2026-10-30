const test=require('node:test');
const assert=require('node:assert/strict');
const {apply}=require('../scripts/preview-game.cjs');
const {previews,validateSnapshot}=require('../assets/ui/state');
const {check}=require('../games/shared/commands');
const {TOOLS}=require('../games/shared/tools');
test('shared validation rejects coerced numeric arguments before execution',()=>{
  for(const value of ['45',NaN,45.5,Infinity,{},true]) {
    const call={name:'fire',arguments:{angle:value,power:70}};
    assert.equal(check(call,TOOLS['tanks-commands']).kind,'ask');
    assert.equal(apply(previews.tanks,call).applied,false);
  }
});
test('preview firing uses shared physics, creates a valid shot path and preserves input',()=>{
  const original=structuredClone(previews.tanks);
  const r=apply(previews.tanks,{name:'fire',arguments:{angle:45,power:70}});
  assert.equal(r.applied,true);assert.match(r.detail,/direct hit/);assert.equal(r.state.players[1].health,65);
  assert.ok(r.animation.path.length>2);assert.equal(validateSnapshot(r.state),true);
  assert.deepEqual(previews.tanks,original);
});
test('preview move stays in bounds and rematch resets the board',()=>{
  const r=apply(previews.tanks,{name:'move',arguments:{direction:'left',distance:100}});
  assert.equal(r.state.players[0].x,70);
  const again=apply(r.state,{name:'move',arguments:{direction:'left',distance:100}});
  assert.equal(again.state.players[0].x,50);
  assert.deepEqual(apply(again.state,{name:'new_match',arguments:{}}).state,previews.tanks);
});
test('preview places available parts relative to anchors and removes only movable parts',()=>{
  const r=apply(previews.machine,{name:'place',arguments:{part:'fan',relation:'below',anchor:'ball'}});
  assert.equal(r.applied,true);assert.deepEqual(r.state.parts.at(-1),{part:'fan',x:3,y:4});
  assert.equal(validateSnapshot(r.state),true);assert.equal(r.state.bin.includes('fan'),false);
  const moved=apply(r.state,{name:'place',arguments:{part:'fan',relation:'above',anchor:'ball'}});assert.equal(moved.applied,true);assert.equal(moved.state.parts.length,r.state.parts.length);assert.equal(moved.state.bin.includes('fan'),false);
  const removed=apply(r.state,{name:'remove',arguments:{part:'fan'}});
  assert.equal(removed.applied,true);assert.equal(removed.state.bin.includes('fan'),true);
  assert.equal(apply(r.state,{name:'remove',arguments:{part:'ball'}}).applied,false);
});
test('machine run simulates a miss and a physically solvable ramp chain',()=>{
  const missed=apply(previews.machine,{name:'run',arguments:{}});
  assert.equal(missed.applied,true);assert.equal(missed.state.simulation.won,false);
  assert.ok(missed.animation.frames.length>2);
  const placed=apply(previews.machine,{name:'place',arguments:{part:'ramp',relation:'below',anchor:'ball'}});
  const solved=apply(placed.state,{name:'run',arguments:{}});
  assert.equal(solved.state.simulation.won,true);
  assert.match(solved.detail,/Puzzle solved/);
  assert.equal(solved.animation.frames.at(-1).bodies[0].x,55+39*9);
});

test('placed fan can be nudged, moved by explicit cells, and removed after a run',()=>{
  const placed=apply(previews.machine,{name:'place',arguments:{part:'fan',relation:'below',anchor:'ball'}}).state;
  const run=apply(placed,{name:'run',arguments:{}}).state;
  const nudge=apply(run,{name:'adjust',arguments:{part:'fan',direction:'left'}});
  assert.equal(nudge.applied,true);assert.deepEqual(nudge.state.parts.at(-1),{part:'fan',x:2,y:4});
  assert.equal(nudge.state.simulation,undefined);assert.equal(nudge.state.motion,undefined);
  const moved=apply(nudge.state,{name:'adjust',arguments:{part:'fan',direction:'down',distance:2}});
  assert.deepEqual(moved.state.parts.at(-1),{part:'fan',x:2,y:6});
  assert.equal(apply(moved.state,{name:'remove',arguments:{part:'fan'}}).state.bin.includes('fan'),true);
  assert.equal(apply(previews.machine,{name:'adjust',arguments:{part:'ball',direction:'left'}}).applied,false);
  assert.equal(apply(placed,{name:'adjust',arguments:{part:'fan',direction:'up',distance:6}}).applied,false);
  assert.equal(apply(placed,{name:'adjust',arguments:{part:'fan',direction:'left',distance:'2'}}).applied,false);
});
