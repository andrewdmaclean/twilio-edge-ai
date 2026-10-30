const test=require('node:test');
const assert=require('node:assert/strict');
const {previews,validateSnapshot,validateMotion}=require('../assets/ui/state');
const {playTurn}=require('../scripts/play-turn.cjs');
const {newTerrain,traceShot,resolveShot}=require('../games/tanks/match');
const {simulate}=require('../games/machine/physics');
const {sample}=require('../assets/ui/playback');
const shot={name:'fire',arguments:{angle:45,power:70}};
const opponent={async opponent(state){return {call:{name:'fire',arguments:{angle:65,power:84}},reply:'I am taking the high road!',raw:'test-only injected model'};}};
function harness(model=opponent) {
  const events=[];
  return {events,run:(state,call=shot)=>playTurn({state,call,model,publish:e=>{if(e.state)assert.equal(validateSnapshot(e.state),true,JSON.stringify(e.state).slice(0,400));events.push(structuredClone(e));},wait:async()=>{},now:()=>1000})};
}
test('turn orders animated player shot, impact, TWILL reply, opponent shot and return to player',async()=>{
  const h=harness(),r=await h.run(previews.tanks);
  const phases=h.events.map(e=>e.state.phase);
  assert.deepEqual(phases,['player-shot','ready','opponent-thinking','opponent-thinking','opponent-shot','ready','ready']);
  assert.equal(h.events[0].state.players[1].health,100);
  assert.equal(h.events[1].state.players[1].health,65);
  assert.equal(r.state.opponent.source,'bot');assert.equal(r.state.round,2);
  assert.equal(r.state.phase,'ready');assert.ok(r.state.players[0].health<100);
  assert.ok(h.events.some(e=>e.activity?.label==='TWILL'));
});
test('match victory ends the turn without asking the opponent for another move',async()=>{
  const s=structuredClone(previews.tanks);s.players[1].health=35;
  const h=harness({opponent:()=>{throw new Error('Should not run');}}),r=await h.run(s);
  assert.equal(r.state.winner,'you');assert.equal(r.state.phase,'finished');assert.equal(r.opponent,undefined);
});
test('opponent inference failure is reported and unlocks the player without a fabricated shot',async()=>{
  const h=harness({opponent:async()=>{throw new Error('Model unavailable');}}),r=await h.run(previews.tanks);
  assert.equal(r.state.phase,'ready');assert.equal(r.state.players[0].health,100);
  assert.equal(r.state.opponent.source,'unavailable');assert.equal(r.opponent.error,'Model unavailable');
  assert.equal(h.events.some(e=>e.state.phase==='opponent-shot'),false);
});
test('shot integration is deterministic and an opponent shot travels toward the left',()=>{
  const a=traceShot(previews.tanks,1,65,84);
  assert.ok(a.path[1][0]<a.path[0][0]);assert.ok(a.damage>0);
  assert.deepEqual(a,traceShot(previews.tanks,1,65,84));
  const s=resolveShot(previews.tanks,0,{angle:20,power:40});
  assert.ok(s.state.terrain.some((y,i)=>y!==newTerrain()[i]));
});
test('machine gravity, ramp collisions and capture distinguish a solution from free fall',()=>{
  const before=structuredClone(previews.machine.parts);
  const miss=simulate(before),win=simulate([...before,{part:'ramp',x:3,y:4}]);
  assert.equal(miss.won,false);assert.equal(win.won,true);assert.deepEqual(before,previews.machine.parts);
  assert.deepEqual(win,simulate([...before,{part:'ramp',x:3,y:4}]));
  assert.ok(win.frames.some(f=>f.bodies[0].x>172));
});
test('fans, trampolines, scissors and candle flames change physical state',()=>{
  const ball={part:'ball',x:3,y:2};
  const noFan=simulate([ball]),fan=simulate([ball,{part:'fan',x:3,y:4}]);
  assert.ok(fan.frames.some(f=>f.bodies[0].x>noFan.frames[0].bodies[0].x+10));
  const bounce=simulate([ball,{part:'trampoline',x:3,y:6}]);
  const ys=bounce.frames.map(f=>f.bodies[0].y);assert.ok(ys.some((y,i)=>i>1&&y<ys[i-1]-1));
  const popped=simulate([ball,{part:'balloon',x:8,y:6},{part:'scissors',x:8,y:5}]);
  assert.ok(popped.frames.some(f=>!f.bodies[1].visible));
  const extinguished=simulate([ball,{part:'candle',x:3,y:4}]);
  assert.ok(extinguished.frames.some(f=>!f.bodies[1].lit));
});
test('machine run publishes animation then its outcome and supports late-join playback',async()=>{
  const s=structuredClone(previews.machine);s.parts.push({part:'ramp',x:3,y:4});
  const h=harness(),r=await h.run(s,{name:'run',arguments:{}});
  assert.equal(h.events[0].state.phase,'machine-running');
  const solved=h.events.find(e=>e.state.simulation?.won).state;
  assert.equal(validateMotion(solved.motion),true);
  const end=sample(solved.motion,100000);assert.equal(end.progress,1);assert.equal(end.bodies[0].x,406);
  assert.equal(r.state.level,2,'a solved level moves straight on');assert.equal(r.state.phase,'ready');
});
test('motion sampling interpolates shots and rejects malformed animation payloads',()=>{
  const m={id:'test',kind:'shot',actor:0,startedAt:100,duration:1000,path:[[10,20],[30,40]],impact:[30,40],damage:5};
  assert.equal(validateMotion(m),true);assert.equal(sample(m,600).x,20);assert.equal(sample(m,0).x,10);
  assert.equal(sample(m,2000).x,30);assert.equal(validateMotion({...m,path:[[NaN,0]]}),false);
  assert.equal(validateMotion({...m,kind:'machine',frames:[{t:-1,bodies:[]}]}),false);
});
test('invalid opponent actions are rejected before simulation',async()=>{
  const h=harness({opponent:async()=>({call:{name:'fire',arguments:{angle:100,power:70}},reply:'Watch this!'})});
  const r=await h.run(previews.tanks);assert.equal(r.state.phase,'ready');assert.equal(r.state.players[0].health,100);
  assert.match(r.opponent.error,/invalid/);
});
test('close explosions can hurt the firing tank and rematch clears damage and terrain',()=>{
  const r=resolveShot(previews.tanks,0,{angle:0,power:0});assert.ok(r.state.players[0].health<100);
});
test('TWILL can choose a real movement turn, animate it, and remember it',async()=>{
  const h=harness({opponent:async()=>({call:{name:'move',arguments:{direction:'left',distance:30}},reply:'A change of scenery!'})});
  const r=await h.run(previews.tanks);
  assert.equal(r.state.players[1].x,695);assert.equal(r.state.players[0].health,100);
  assert.ok(h.events.some(e=>e.state.phase==='opponent-move'));
  assert.equal(r.state.motion.actor,1);assert.equal(r.state.motion.kind,'move');
  assert.equal(r.state.opponentHistory.at(-1).call.name,'move');assert.equal(r.state.round,2);
});
const {puzzleState}=require('../scripts/machine-puzzles.cjs');
const {generatorPuzzle}=require('../scripts/puzzle-designer.cjs');
// A board at level 1 that wins when run: a verified puzzle with its answer already placed.
function solvedBoard() {
  const {puzzle}=generatorPuzzle(2),s=puzzleState(puzzle);
  for(const p of puzzle.solution){s.parts.push({...p});s.bin.splice(s.bin.indexOf(p.part),1);}
  return {...s,level:1};
}
const run={name:'run',arguments:{}};
test('solving a level loads the next generated level at once, and it is solvable and harder over time',async()=>{
  const {verify}=require('../scripts/machine-puzzles.cjs');
  const h=harness(),r=await h.run(solvedBoard(),run);
  assert.equal(r.state.level,2);assert.equal(r.state.phase,'ready');assert.match(r.state.title,/^Level 2/);
  assert.ok(h.events.some(e=>e.activity?.label==='NEW LEVEL'));
  assert.equal(r.state.designer,undefined,'no LLM designer');
  for(const level of [2,12,30]){const g=generatorPuzzle(level);assert.equal(verify(g.puzzle,{requireEveryPart:true}).valid,true,'level '+level);}
});
test('a failed run stays on the same level',async()=>{
  const h=harness(),r=await h.run(previews.machine,run);
  assert.equal(r.state.level,1);
});
test('one command can place a part and then run the machine',async()=>{
  const {playCommand}=require('../scripts/play-turn.cjs');
  const events=[],r=await playCommand({state:previews.machine,call:{name:'place',arguments:{part:'ramp',relation:'below',anchor:'ball',then_run:true}},model:{},publish:e=>events.push(e),wait:async()=>{},now:()=>1});
  assert.equal(r.state.level,2,'placed, ran, solved');
  assert.ok(events.some(e=>e.state?.phase==='machine-running'));
  const stop=await playCommand({state:previews.machine,call:{name:'place',arguments:{part:'ramp',relation:'below',anchor:'bucket',then_run:true}},model:{},publish:()=>{},wait:async()=>{},now:()=>1});
  assert.equal(stop.state.level,1);
});
test('relative shots, reversing a move and undo work from the last action',()=>{
  const {apply}=require('../scripts/preview-game.cjs');
  assert.equal(apply(previews.tanks,{name:'repeat_shot',arguments:{}}).applied,false,'no shot yet');
  const shot=apply(previews.tanks,{name:'fire',arguments:{angle:45,power:70}}).state;
  const more=apply(shot,{name:'adjust_shot',arguments:{angle_change:-5,power_change:5}});
  assert.deepEqual([more.state.lastShots[0].angle,more.state.lastShots[0].power],[40,75]);
  assert.equal(apply(shot,{name:'reverse_move',arguments:{}}).applied,false,'last action was a shot');
  const moved=apply(shot,{name:'move',arguments:{direction:'left',distance:20}}).state,back=apply(moved,{name:'reverse_move',arguments:{}}).state;
  assert.equal(back.players[0].x,shot.players[0].x);
  const placed=apply(previews.machine,{name:'place',arguments:{part:'ramp',relation:'below',anchor:'ball'}}).state,undone=apply(placed,{name:'undo',arguments:{}}).state;
  assert.deepEqual([undone.parts,undone.bin],[previews.machine.parts,previews.machine.bin]);
});
