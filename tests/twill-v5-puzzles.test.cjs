const test=require('node:test'),assert=require('node:assert/strict');
const {seededRandom}=require('../scripts/seeded-random.cjs');
const {twillRows}=require('../scripts/gen-twill-training-v5.cjs');
const {buildTwillNotebook,buildOpponentPrompt,opponentPrompt}=require('../scripts/opponent-prompt.cjs');
const {finalCompletion}=require('../scripts/training-contract.cjs');
const {previews}=require('../assets/ui/state');
const P=require('../scripts/machine-puzzles.cjs');
const {generate}=require('../scripts/gen-puzzle-training-v5.cjs');
const {grammar,campaign,matchesRequest}=require('../scripts/puzzle-designer.cjs');
test('seeded random is reproducible and does not cycle within 100k draws',()=>{
  const a=seededRandom('x'),b=seededRandom('x');assert.equal(a(),b());
  const r=seededRandom(5),first=[r(),r(),r()];let cycled=false;
  for(let i=0;i<100000;i++){const v=r();if(v===first[0]&&r()===first[1]){cycled=true;break;}}
  assert.equal(cycled,false);
});
test('notebook keeps the legacy grammar and observation and shows a fresh hit plainly',()=>{
  const s=structuredClone(previews.tanks);
  s.lastShots=[{angle:45,power:60,miss:0,damage:35,hit:true,targetX:725,shooterX:170,wind:3},null];
  const nb=buildTwillNotebook(s),legacy=buildOpponentPrompt(s);
  assert.equal(nb.grammar,legacy.grammar);assert.deepEqual(nb.observation,legacy.observation);
  assert.match(nb.messages[1].content,/hit you here for 35 damage/);
  assert.equal(opponentPrompt(s,'legacy').messages.length,6);assert.throws(()=>opponentPrompt(s,'v9'),/Unknown/);
});
test('v5 TWILL rows replay the notebook and always dodge a fresh hit when there is room',async()=>{
  const rows=await twillRows(20);assert.ok(rows.length>20);
  for(const r of rows){
    assert.deepEqual(finalCompletion(r).input,buildTwillNotebook(r.state).messages);
    const o=buildTwillNotebook(r.state).observation,last=o.recentActions.at(-1);
    const fresh=o.incomingShot?.damage>0&&o.incomingShot.targetX===o.yourX&&o.incomingShot.shooterX===o.targetX&&last?.call?.name!=='move'&&(o.movement.left>=20||o.movement.right>=20);
    assert.equal(r.gold.name==='move',fresh);
  }
});
test('puzzle format round-trips and the authored puzzle verifies with a one-step command witness',()=>{
  const text='fixed: ball 3 2, ramp 5 6, bucket 9 10\nbin: ramp, fan\nsolution: ramp 3 4',z=P.parse(text);
  assert.equal(P.format(z),text);const v=P.verify(z,{requireEveryPart:true});
  assert.equal(v.valid,true);assert.equal(v.steps,1);
});
test('verifier rejects trivial, unwinnable, out-of-bin, repeated and malformed designs',()=>{
  const reason=t=>P.verify(P.parse(t)).reason;
  assert.equal(reason('fixed: ball 3 2, ramp 5 6, bucket 9 10\nbin: fan\nsolution: ramp 3 4'),'answer uses a part not in the bin');
  assert.equal(reason('fixed: ball 3 2, ramp 5 6, bucket 9 10\nbin: ramp\nsolution: ramp 12 1'),'answer does not win');
  assert.equal(reason('fixed: ball 3 2, ramp 5 6, bucket 9 10\nbin: ramp, ramp\nsolution: ramp 3 4, ramp 14 4'),'answer repeats a part');
  assert.equal(P.verify(P.parse('nonsense')).reason,'malformed');
});
test('generated puzzles all verify, cover every difficulty and keep families in one split',()=>{
  const rows=generate({count:60}),owner=new Map();
  assert.deepEqual(new Set(rows.map(r=>r.difficulty)),new Set(['easy','medium','hard']));
  for(const r of rows){
    assert.equal(P.verify(P.parse(r.messages.at(-1).content),{requireEveryPart:true}).valid,true);
    if(owner.has(r.family))assert.equal(owner.get(r.family),r.split);owner.set(r.family,r.split);
  }
});
test('designer campaign requests are checked separately from puzzle validity',()=>{
  assert.match(grammar(),/^root ::= "fixed: "/);
  const req=campaign(30),z=P.parse('fixed: ball 3 2, ramp 5 6, bucket 9 10\nbin: ramp, fan\nsolution: ramp 3 4');
  assert.equal(req.difficulty,'hard');assert.equal(matchesRequest(z,{answer:['ramp'],spares:1}),true);assert.equal(matchesRequest(z,req),false);
});
