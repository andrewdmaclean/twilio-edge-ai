const test=require('node:test');
const assert=require('node:assert/strict');
const {createModel,runtimeArguments}=require('../scripts/preview-model.cjs');
const {VERSION}=require('../scripts/training-contract.cjs');
const {previews}=require('../assets/ui/state');
test('managed adapter argv is opt-in and external identity remains unknown unless reported',()=>{
  const base={modelPath:'base.gguf',port:1234};
  assert.equal(runtimeArguments(base).includes('--lora'),false);
  const argv=runtimeArguments({...base,loraPath:'adapter.gguf',native:true});
  assert.equal(argv[argv.indexOf('--lora')+1],'adapter.gguf');assert.equal(argv.includes('--server'),false);
  const external=createModel({url:'http://external',promptVersion:VERSION});
  assert.equal(external.metadata.adapter.status,'unknown');assert.equal(external.metadata.loaded,false);
  assert.throws(()=>createModel({url:'http://external',loraPath:'adapter.gguf'}),/managed server/);
});
test('compact inference shares the dataset prompt and does not inject tool schemas',async()=>{
  const original=global.fetch,requests=[];
  global.fetch=async(url,options)=>{
    const body=JSON.parse(options.body);requests.push({url,body});
    return {ok:true,json:async()=>url.endsWith('/apply-template')?{prompt:'rendered'}:{content:'<tool_call>\n{"name":"adjust","arguments":{"part":"fan","direction":"left","distance":null}}\n</tool_call>'}};
  };
  try{
    const model=createModel({url:'http://external',promptVersion:VERSION});
    const result=await model.infer('machine','Move the fan left',previews.machine);
    assert.equal(result.call.name,'adjust');assert.equal(result.validation.kind,'call');
    assert.equal(requests[0].body.tools,undefined);assert.match(requests[0].body.messages[1].content,/authoritative board/);
    assert.equal(requests[1].body.temperature,0);assert.equal(requests[1].body.seed,350);
  }finally{global.fetch=original;}
});
