const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {retime}=require('../services/arcade/assets/ui/sync-bridge.js');
const {syncToken}=require('../services/arcade/lib/sync.cjs');
test('display re-times a turn: events keep their spacing and motion stays in step',()=>{
  const t0=1000,visual={turn:'a',t0,at:0,state:{motion:{startedAt:1120}}},settled={turn:'a',t0,at:2500,state:{motion:{startedAt:1120}}};
  const a=retime(visual,50000),b=retime(settled,50000);
  assert.equal(b.when-a.when,2500);
  assert.equal(a.state.motion.startedAt,50120);assert.equal(b.state.motion.startedAt,50120,'same motion, same start');
  assert.equal(visual.state.motion.startedAt,1120,'input untouched');
});
test('Sync access token is a valid HS256 JWT with a Sync grant',()=>{
  const tok=syncToken({accountSid:'AC1',apiKey:'SK1',apiSecret:'s3cret',serviceSid:'IS1',identity:'display-x',now:()=>1700000000000});
  const [h,b,sig]=tok.split('.');
  assert.equal(sig,crypto.createHmac('sha256','s3cret').update(`${h}.${b}`).digest('base64url'));
  const body=JSON.parse(Buffer.from(b,'base64url'));
  assert.deepEqual(body.grants,{identity:'display-x',data_sync:{service_sid:'IS1'}});
  assert.equal(body.iss,'SK1');assert.equal(body.sub,'AC1');assert.equal(body.exp-body.iat,3600);
});
test('long machine runs are thinned to fit a Sync item; short ones are untouched',()=>{
  const {fit}=require('../services/arcade/lib/hosted.cjs');
  const frame=i=>({t:i*40,bodies:Array.from({length:6},(_,k)=>({index:k,x:100.123456+i,y:200.654321+k,visible:true,lit:false}))});
  const big={game:'machine',motion:{kind:'machine',frames:Array.from({length:300},(_,i)=>frame(i)),duration:12000}};
  const out=fit(big);
  assert.ok(JSON.stringify(out).length<=15000);assert.ok(out.motion.frames.length<300);
  assert.deepEqual(out.motion.frames.at(-1),big.motion.frames.at(-1),'the final frame is kept');
  const small={game:'machine',motion:{kind:'machine',frames:[frame(0),frame(1)],duration:80}};
  assert.equal(fit(small),small);
});
test('an empty board document (created by a display) is treated as a fresh game',async()=>{
  const engine=require('../services/arcade/lib/engine.cjs');const status=engine.status;engine.status=()=>({ready:false});
  const game=require('../services/arcade/lib/hosted.cjs');
  const docs=new Map([['tanks-main',{data:{},revision:'1'}],['arcade',{data:{current:'tanks'},revision:'1'}]]);
  const sync={getDoc:async n=>docs.get(n)??null,setDoc:async(n,d)=>{docs.set(n,{data:d,revision:'2'});return '2';},addItem:async()=>0};
  const warm=await game.warmStep({...sync},{}).catch(e=>e);
  assert.ok(!(warm instanceof TypeError),'warm-up reads a usable board: '+warm?.message);
  const r=await game.playerMove(sync,'fire at 45 power 70','tanks');
  assert.match(r.reply,/warming up/);engine.status=status;
});
