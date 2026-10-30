const test=require('node:test');
const assert=require('node:assert/strict');
const {createMockSync}=require('../scripts/mock-sync.cjs');
const {previews}=require('../assets/ui/state');
test('mock Sync broadcasts identical state and stream updates to two room subscribers',()=>{
  const hub=createMockSync(),a=[],b=[],other=[];
  hub.subscribe('same-room',e=>a.push(e));hub.subscribe('same-room',e=>b.push(e));hub.subscribe('other-room',e=>other.push(e));
  const state=structuredClone(previews.tanks);state.players[0].x=190;
  assert.equal(hub.publish('same-room',{state,activity:{game:'tanks',text:'Moved right.',label:'PREVIEW APPLIED'}}),1);
  assert.deepEqual(a,b);assert.equal(a.length,3);assert.equal(other.length,1);
  assert.equal(a[1].state.players[0].x,190);
  state.players[0].x=999;assert.equal(hub.room('same-room').states.tanks.players[0].x,190);
});
test('reconnect bootstraps latest documents and bounded recent stream history',()=>{
  const hub=createMockSync();
  for(let i=0;i<20;i++)hub.publish('room',{activity:{game:'machine',text:`Move ${i}`,label:'PREVIEW FEEDBACK'}});
  const state=structuredClone(previews.machine);state.title='Latest board';hub.publish('room',{state});
  const events=[];hub.subscribe('room',e=>events.push(e));
  assert.equal(events.length,1);assert.equal(events[0].type,'bootstrap');assert.equal(events[0].events.length,18);
  assert.equal(events[0].events[1].state.title,'Latest board');assert.equal(events[0].events[2].text,'Move 4');
});
test('unsubscribe stops delivery and expired idle rooms are reclaimed',()=>{
  let clock=0;const hub=createMockSync({now:()=>clock,maxRooms:1,ttl:10}),events=[];
  const stop=hub.subscribe('old',e=>events.push(e));clock=20;
  assert.throws(()=>hub.room('new'),/Too many/);stop();hub.room('new');
  assert.throws(()=>hub.room('old'),/Too many/);assert.equal(events.length,1);
});
test('room validation rejects ambiguous or unbounded identifiers',()=>{
  const hub=createMockSync();for(const id of ['',null,'../bad','a'.repeat(65)])assert.throws(()=>hub.room(id),/Invalid/);
});
