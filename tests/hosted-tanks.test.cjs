const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {retime}=require('../services/tanks/assets/ui/sync-bridge.js');
const {syncToken}=require('../services/tanks/lib/sync.cjs');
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
