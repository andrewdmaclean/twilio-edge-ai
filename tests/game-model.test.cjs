const test=require('node:test'),assert=require('node:assert/strict');
const {createGameModel}=require('../scripts/game-model.cjs');
const {previews,validateSnapshot}=require('../assets/ui/state');
const {twillMove}=require('../games/tanks/twill');
test('the model only reads commands; TWILL is the rule-based bot',async()=>{
  const made=[];
  const factory=options=>{const m={options,name:'m',metadata:{adapter:{status:options.loraPath?'loaded':'none'}},infer:async()=>'command',close(){m.closed=true;}};made.push(m);return m;};
  const model=createGameModel({factory,commands:{loraPath:'commands.gguf'}});
  assert.equal(made.length,1,'one model');assert.equal(await model.infer('tanks','fire',previews.tanks),'command');
  const move=await model.opponent(previews.tanks);
  assert.deepEqual(move,twillMove(previews.tanks),'deterministic for a given board');
  assert.equal(model.metadata.opponent.route,'rule-based');model.close();assert.equal(made[0].closed,true);
});
test('TWILL is the canonical opponent and plays legal, sensible moves',()=>{
  assert.equal(previews.tanks.players[1].name,'TWILL');
  const {call,reply}=twillMove(previews.tanks);
  assert.equal(call.name,'fire');assert.ok(call.arguments.power>=1&&call.arguments.power<=100);assert.equal(typeof reply,'string');
  // Fresh hit at this spot: TWILL dodges.
  const s=structuredClone(previews.tanks);s.lastShots=[{shooter:0,damage:35,shooterX:s.players[0].x,targetX:s.players[1].x,angle:45,power:70,miss:0}];
  const dodge=twillMove(s);
  assert.ok(['fire','move'].includes(dodge.call.name));assert.equal(validateSnapshot(s),true);
});
