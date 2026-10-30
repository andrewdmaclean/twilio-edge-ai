// Live integration check: requires `npm run ui` and the actual local model weights.
const assert=require('node:assert/strict');
const {validateSnapshot}=require('../assets/ui/state');
const base=process.env.UI_URL||'http://localhost:3001';
async function subscribe(room) {
  const abort=new AbortController();
  const response=await fetch(`${base}/api/preview/events?room=${encodeURIComponent(room)}`,{signal:abort.signal});
  assert.equal(response.status,200);
  const events=[];
  const pump=(async()=>{
    let pending='';const decoder=new TextDecoder();
    try {for await(const chunk of response.body){
      pending+=decoder.decode(chunk,{stream:true});
      let end;while((end=pending.indexOf('\n\n'))>=0){
        const frame=pending.slice(0,end);pending=pending.slice(end+2);
        const data=frame.split('\n').filter(l=>l.startsWith('data: ')).map(l=>l.slice(6)).join('\n');
        if(data){const event=JSON.parse(data);if(event.type==='snapshot')assert.equal(validateSnapshot(event.state),true);events.push(event);}
      }
    }} catch(error){if(!abort.signal.aborted)throw error;}
  })();
  return {events,close(){abort.abort();},pump};
}
async function until(predicate) {
  const end=Date.now()+10000;
  while(!predicate()){if(Date.now()>end)throw new Error('Timed out waiting for mock Sync event.');await new Promise(r=>setTimeout(r,20));}
}
async function command(room,game,text) {
  const response=await fetch(`${base}/api/preview/command`,{method:'POST',headers:{'Content-Type':'application/json',Origin:base},body:JSON.stringify({session:room,game,text}),signal:AbortSignal.timeout(240000)});
  const result=await response.json();assert.equal(response.status,200,JSON.stringify(result));assert.equal(result.applied,true,JSON.stringify(result));return result;
}
async function run() {
  const room=`check-${Date.now()}`,clients=[];
  try {
    const a=await subscribe(room),b=await subscribe(room),other=await subscribe(`${room}-other`);clients.push(a,b,other);
    await until(()=>a.events.length&&b.events.length&&other.events.length);
    const tank=await command(room,'tanks','Fire at angle 45, power 70');
    assert.ok(tank.opponent?.call,JSON.stringify(tank.opponent));assert.ok(tank.opponent.reply.length>0);
    assert.equal(tank.state.phase,'ready');assert.equal(tank.state.round,2);
    assert.ok(tank.state.players[0].health>=0&&tank.state.players[0].health<=100);assert.ok(tank.state.players[1].health<100);
    console.log(JSON.stringify({stage:'tank-turn',model:tank.model,opponent:tank.opponent.call,reply:tank.opponent.reply,health:tank.state.players.map(p=>p.health),ms:tank.ms}));
    await command(room,'machine','Put the ramp below the ball');
    const machine=await command(room,'machine','Run the machine');
    assert.equal(machine.state.simulation.won,true);assert.equal(machine.state.phase,'ready');
    await until(()=>a.events.some(e=>e.state?.simulation?.won)&&b.events.length===a.events.length);
    assert.deepEqual(a.events,b.events);assert.equal(other.events.length,1);
    assert.ok(a.events.some(e=>e.state?.phase==='player-shot'));assert.ok(a.events.some(e=>['opponent-shot','opponent-move'].includes(e.state?.phase)));assert.ok(a.events.some(e=>e.state?.phase==='machine-running'));
    const reconnect=await subscribe(room);clients.push(reconnect);await until(()=>reconnect.events.length);
    const latest=reconnect.events[0].events;
    assert.equal(latest.find(e=>e.state?.game==='machine').state.simulation.won,true);
    assert.equal(latest.find(e=>e.state?.game==='tanks').state.opponent.reply,tank.opponent.reply);
    console.log(JSON.stringify({pass:true,model:machine.model,subscribers:2,roomIsolation:true,reconnect:true,simulation:machine.state.simulation,eventsPerDisplay:a.events.length}));
  } finally {for(const c of clients)c.close();await Promise.allSettled(clients.map(c=>c.pump));}
}
run().catch(error=>{console.error(error);process.exitCode=1;});
