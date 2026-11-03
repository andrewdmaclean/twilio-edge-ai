const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {twilioApi,addModel,removeModel,snapshot,reattach,manifestFor}=require('../services/llm/model.cjs');
const {piecePaths,MODELS}=require('../services/llm/lib/models.cjs');
// A stand-in for Twilio's Serverless API: one deployed Service whose build has Granite, llama.cpp and the manifest.
function fakeTwilio(){
  const v=(sid,p,asset='ZH'+sid)=>({sid,path:p,asset_sid:asset});
  const granite=piecePaths('granite-4.0-350m').map((p,i)=>v('ZNg'+i,p));
  const state={builds:{ZB1:{sid:'ZB1',asset_versions:[...granite,v('ZNl','/llama-llama-server.gz.bin'),v('ZNm','/manifest.json','ZHmanifest'),v('ZNp','/playground.html')],
    function_versions:[{sid:'ZF1',path:'/sms'},{sid:'ZF2',path:'/voice'}],dependencies:[{name:'@twilio/runtime-handler',version:'2.1.2'}],runtime:'node24'}},
    env:{sid:'ZE1',unique_name:'production',build_sid:'ZB1'},uploads:[],creates:[],buildForms:[],deploys:[],n:0};
  const json=(body,status=200)=>({ok:status<300,status,json:async()=>body});
  const fetchImpl=async(url,{method,body})=>{
    const u=new URL(url),p=u.pathname;
    if(method==='GET'&&p==='/v1/Services')return json({services:[{sid:'ZS1',unique_name:'twilio-llm'},{sid:'ZS9',unique_name:'other'}],meta:{next_page_url:null}});
    if(method==='GET'&&p==='/v1/Services/ZS1/Environments')return json({environments:[state.env],meta:{}});
    if(method==='GET'&&/\/Builds\/ZB\d+$/.test(p))return json(state.builds[p.split('/').pop()]);
    if(method==='GET'&&/\/Builds\/ZB\d+\/Status$/.test(p))return json({status:'completed'});
    if(method==='GET'&&p==='/v1/Services/ZS1/Assets')return json({assets:[],meta:{}});
    if(method==='POST'&&p==='/v1/Services/ZS1/Assets'){state.creates.push(new URLSearchParams(body).get('FriendlyName'));return json({sid:'ZHnew'+state.creates.length});}
    if(method==='POST'&&u.host==='serverless-upload.twilio.com'){
      const sid='ZNnew'+(++state.n),entry={sid,asset:p.split('/')[5],path:body.get('Path'),visibility:body.get('Visibility'),size:body.get('Content').size,text:body.get('Path')==='/manifest.json'?await body.get('Content').text():null};
      state.uploads.push(entry);return json({sid,path:entry.path,asset_sid:entry.asset});}
    if(method==='POST'&&p==='/v1/Services/ZS1/Builds'){
      const f=new URLSearchParams(body),sid='ZB'+(Object.keys(state.builds).length+1);state.buildForms.push(f);
      const byPath=new Map([...Object.values(state.builds).flatMap(b=>b.asset_versions),...state.uploads].map(x=>[x.sid,x]));
      state.builds[sid]={sid,status:'building',asset_versions:f.getAll('AssetVersions').map(s=>({sid:s,path:byPath.get(s).path,asset_sid:byPath.get(s).asset_sid||byPath.get(s).asset})),
        function_versions:f.getAll('FunctionVersions').map(s=>({sid:s})),dependencies:state.builds.ZB1.dependencies,runtime:f.get('Runtime')};
      return json(state.builds[sid]);}
    if(method==='POST'&&p==='/v1/Services/ZS1/Environments/ZE1/Deployments'){const b=new URLSearchParams(body).get('BuildSid');state.deploys.push(b);state.env.build_sid=b;return json({sid:'ZD1'});}
    throw new Error(`unexpected ${method} ${url}`);
  };
  return {state,api:twilioApi({accountSid:'AC1',authToken:'t',fetchImpl})};
}
const quiet={log:()=>{},pollMs:0};
const fakeFile=id=>{const f=path.join(os.tmpdir(),`model-${process.pid}-${id}.gguf`);fs.writeFileSync(f,'');fs.truncateSync(f,MODELS[id].bytes);return f;};

test('add uploads one model as protected pieces and redeploys everything already there plus it',async()=>{
  const {state,api}=fakeTwilio(),file=fakeFile('smollm2-135m');
  const r=await addModel(api,'smollm2-135m',{file,...quiet});
  const pieces=state.uploads.filter(u=>u.path.startsWith('/models/'));
  assert.deepEqual(pieces.map(u=>u.path).sort(),piecePaths('smollm2-135m'));
  assert.ok(pieces.every(u=>u.visibility==='protected'));
  assert.equal(pieces.reduce((a,u)=>a+u.size,0),MODELS['smollm2-135m'].bytes,'the pieces add up to the file');
  const manifest=JSON.parse(state.uploads.find(u=>u.path==='/manifest.json').text);
  assert.deepEqual(Object.keys(manifest.models).sort(),['granite-4.0-350m','smollm2-135m']);
  assert.deepEqual(manifest.bundle,['llama-llama-server.gz.bin']);
  assert.equal(state.uploads.find(u=>u.path==='/manifest.json').asset,'ZHmanifest','a new version of the same manifest asset');
  const f=state.buildForms[0],assets=f.getAll('AssetVersions');
  assert.deepEqual(f.getAll('FunctionVersions'),['ZF1','ZF2']);
  assert.ok(!assets.includes('ZNm'),'old manifest replaced');assert.ok(['ZNg0','ZNl','ZNp'].every(s=>assets.includes(s)),'Granite, llama.cpp and the page kept');
  assert.equal(f.get('Dependencies'),'"[{"name":"@twilio/runtime-handler","version":"2.1.2"}]"');assert.equal(f.get('Runtime'),'node24');
  assert.deepEqual(state.deploys,['ZB2']);assert.deepEqual(r.models,['granite-4.0-350m','smollm2-135m']);
  assert.equal(await addModel(api,'smollm2-135m',{file,...quiet}),null,'adding it twice does nothing');
  fs.rmSync(file);
});
test('remove takes one model out; Granite, the default, cannot be removed',async()=>{
  const {state,api}=fakeTwilio(),file=fakeFile('smollm2-135m');
  await addModel(api,'smollm2-135m',{file,...quiet});fs.rmSync(file);
  const r=await removeModel(api,'smollm2-135m',quiet);
  assert.deepEqual(r.models,['granite-4.0-350m']);
  assert.ok(!state.builds[state.env.build_sid].asset_versions.some(a=>a.path.startsWith('/models/smollm2-135m/')));
  await assert.rejects(removeModel(api,'granite-4.0-350m',quiet),/default/);
});
test('a standard redeploy keeps added models: snapshot before, reattach the same uploads after',async()=>{
  const {state,api}=fakeTwilio(),file=fakeFile('smollm2-135m');
  await addModel(api,'smollm2-135m',{file,...quiet});fs.rmSync(file);
  const saved=await snapshot(api),uploadsBefore=state.uploads.length;
  assert.deepEqual(saved.map(s=>s.path),piecePaths('smollm2-135m'));
  state.env.build_sid='ZB1';// what `twilio serverless:deploy` leaves: a build with Granite only
  const r=await reattach(api,saved,quiet);
  assert.deepEqual(r.models,['granite-4.0-350m','smollm2-135m']);
  assert.equal(state.uploads.length,uploadsBefore+1,'only a new manifest is uploaded, no model pieces');
  assert.equal(await reattach(api,saved,quiet),null,'nothing to do once they are back');
});
test('the manifest lists each model\'s pieces in order and the llama.cpp files',()=>{
  const m=manifestFor(['/models/b/01.bin','/manifest.json','/models/b/00.bin','/llama-x.gz.bin','/models/a/00.bin','/playground.js']);
  assert.deepEqual(m,{bundle:['llama-x.gz.bin'],models:{a:['/models/a/00.bin'],b:['/models/b/00.bin','/models/b/01.bin']},adapters:[]});
});
