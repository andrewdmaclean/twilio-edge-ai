// Real-model smoke check. Run with `npm run ui` active.
const assert=require('node:assert/strict');
const base=process.env.UI_URL||'http://localhost:3001';
async function main() {
  const session=`behavior-${Date.now()}`,actions=[];
  for(const text of ['Fire at angle 45, power 70','Move left 0 pixels','Move left 0 pixels']) {
    const response=await fetch(base+'/api/preview/command',{method:'POST',headers:{'Content-Type':'application/json',Origin:base},body:JSON.stringify({session,game:'tanks',text}),signal:AbortSignal.timeout(240000)});
    const out=await response.json();assert.equal(response.status,200,JSON.stringify(out));
    assert.ok(out.opponent?.call,JSON.stringify(out.opponent));
    actions.push(out.opponent.call);
    const observation=out.opponent.observation;
    if(out.opponent.call.name==='fire')assert.ok(!observation.knownFailedShots.some(s=>s.angle===out.opponent.call.arguments.angle&&s.power===out.opponent.call.arguments.power));
    console.log(JSON.stringify({turn:actions.length,action:out.opponent.call,reply:out.opponent.reply,twillX:out.state.players[1].x,health:out.state.players.map(p=>p.health),lastShot:out.state.lastShots?.[1]}));
    assert.equal(out.state.opponentHistory.length,actions.length);
    if(out.state.winner)break;
  }
  assert.ok(actions.some(a=>a.name==='move'),'No model-selected movement observed in this smoke run.');
  assert.ok(actions.some(a=>a.name==='fire'),'No model-selected firing observed in this smoke run.');
  console.log(JSON.stringify({pass:true,realModel:true,movement:true,firing:true,history:true,noRepeatedFailedShot:true}));
}
main().catch(error=>{console.error(error);process.exitCode=1;});
