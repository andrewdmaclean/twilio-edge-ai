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
  const {fit}=require('../services/arcade/lib/core.cjs');
  const frame=i=>({t:i*40,bodies:Array.from({length:6},(_,k)=>({index:k,x:100.123456+i,y:200.654321+k,visible:true,lit:false}))});
  const big={game:'machine',motion:{kind:'machine',frames:Array.from({length:300},(_,i)=>frame(i)),duration:12000}};
  const out=fit(big);
  assert.ok(JSON.stringify(out).length<=15000);assert.ok(out.motion.frames.length<300);
  assert.deepEqual(out.motion.frames.at(-1),big.motion.frames.at(-1),'the final frame is kept');
  const small={game:'machine',motion:{kind:'machine',frames:[frame(0),frame(1)],duration:80}};
  assert.equal(fit(small),small);
});
test('each game reads only its own board; an empty board is a fresh game',async()=>{
  const engine=require('../services/arcade/lib/engine.cjs'),status=engine.status;engine.status=()=>({ready:false});
  const tanks=require('../services/arcade/lib/tanks.cjs'),machine=require('../services/arcade/lib/machine.cjs');
  const {previews}=require('../assets/ui/state');
  const solved={...structuredClone(previews.machine),level:7};
  const docs=new Map([['tanks-main',{data:{},revision:'1'}],['machine-main',{data:{state:solved,activity:[]},revision:'1'}]]);
  const sync={getDoc:async n=>docs.get(n)??null,setDoc:async()=>'2',addItem:async()=>0};
  assert.equal((await tanks.room(sync)).data.state.game,'tanks','empty Tanks board starts fresh');
  assert.equal((await machine.room(sync)).data.state.level,7,'Machine keeps its own board');
  assert.match((await tanks.playerMove(sync,'fire at 45 power 70')).reply,/warming up/);
  engine.status=status;
});
test('each game speaks its own lines; "...and run it" is a run, not a placement',()=>{
  const tanks=require('../services/arcade/lib/tanks.cjs'),machine=require('../services/arcade/lib/machine.cjs');
  assert.equal(tanks.spokenLine({reply:'',call:{name:'fire'}}),'Shot away! Watch the screen.');
  assert.equal(machine.spokenLine({reply:'',call:{name:'place',arguments:{then_run:true}},won:false}),'Here goes! Watch the screen.');
  assert.equal(machine.spokenLine({reply:'',call:{name:'place',arguments:{then_run:true}},won:true}),'You solved it! Here comes the next level.');
  assert.equal(machine.spokenLine({reply:'',call:{name:'place',arguments:{then_run:false}}}),'Placed. Say run the machine when you are ready.');
  assert.match(tanks.GREETING,/Tiny Tanks/);assert.match(machine.GREETING,/Incredible Machine/);
});
test('a keypad choice opens that game on any other arcade page, and leaves its own page alone',async()=>{
  const {navTarget}=require('../services/arcade/assets/ui/sync-bridge.js');
  const pages={tanks:'/tanks.html',machine:'/machine.html'};
  assert.equal(navTarget({game:'tanks',at:1},{pages}),'/tanks.html','landing page opens Tanks');
  assert.equal(navTarget({game:'machine',at:1},{pages,game:'tanks'}),'/machine.html','Tanks page opens the Machine');
  assert.equal(navTarget({game:'tanks',at:1},{pages,game:'tanks'}),null,'already showing');
  assert.equal(navTarget({game:'chess'},{pages}),null);assert.equal(navTarget(null,{pages}),null);
  const {choose}=require('../services/arcade/lib/arcade.cjs'),writes=[];
  await choose({setDoc:async(n,d)=>writes.push([n,d.game])},'machine');
  assert.deepEqual(writes,[['arcade','machine']]);
  await assert.rejects(choose({setDoc:async()=>{}},'chess'));
});
