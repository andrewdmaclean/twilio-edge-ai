// Real-model smoke check for board-aware machine commands.
const assert=require('node:assert/strict');
const base=process.env.UI_URL||'http://localhost:3001';
async function main() {
  const session=`parts-${Date.now()}`;
  async function command(text) {
    const r=await fetch(base+'/api/preview/command',{method:'POST',headers:{'Content-Type':'application/json',Origin:base},body:JSON.stringify({session,game:'machine',text}),signal:AbortSignal.timeout(240000)});
    const out=await r.json();assert.equal(r.status,200,JSON.stringify(out));assert.equal(out.applied,true,JSON.stringify(out));
    console.log(JSON.stringify({text,call:out.call,detail:out.detail,fan:out.state.parts.find(p=>p.part==='fan')}));return out;
  }
  await command('Put the fan below the ball');
  const left=await command('Move the fan left');assert.equal(left.call.name,'adjust');assert.equal(left.state.parts.at(-1).x,2);
  const down=await command('Move the fan down 2 cells');assert.equal(down.state.parts.at(-1).y,6);
  const relative=await command('Put the fan right of the bucket');assert.equal(relative.state.parts.at(-1).x,12);assert.equal(relative.state.parts.length,4);
  const removed=await command('Remove the fan');assert.equal(removed.state.bin.includes('fan'),true);
  console.log(JSON.stringify({pass:true,realModel:true,placement:true,nudge:true,explicitMove:true,relativeMove:true,remove:true}));
}
main().catch(e=>{console.error(e);process.exitCode=1;});
