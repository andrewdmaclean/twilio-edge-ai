// Run reserved evaluation once, only after the validation-only checkpoint selection is complete.
const fs=require('node:fs'),{spawn}=require('node:child_process');
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function run(command,args,log,env=process.env){
  const fd=fs.openSync(log,'a');
  try{await new Promise((resolve,reject)=>{const p=spawn(command,args,{env,stdio:['ignore',fd,fd]});p.once('error',reject);p.once('exit',code=>code===0?resolve():reject(Error(command+' exited '+code+'; see '+log)));});}finally{fs.closeSync(fd);}
}
async function main(){
  const runtime=process.argv[2];if(!runtime)throw Error('Supply native llama-server path');
  const selection='hf/game-training-v3/checkpoint-selection.json',deadline=Date.now()+4*3600_000;
  while(!fs.existsSync(selection)){if(Date.now()>deadline)throw Error('Selection wait timed out');await pause(2000);}
  const selected=JSON.parse(fs.readFileSync(selection));
  console.log(JSON.stringify({selectedEpoch:selected.selected.epoch,validation:selected.selected.score}));
  const common=['scripts/eval-game-training-v2.cjs','--runtime',runtime,'--data','hf/game-training-v3','--split','fresh,blind','--tasks','commands','--gpu-layers','99'];
  const evaluations=[['base',null],['old-adapter','hf/game-training-v2.1/commands.gguf'],['selected-adapter',selected.selected.path]].map(async([name,lora])=>{
    const report=`docs/benchmarks/game-training-v3-${name}-reserved.json`;
    await run(process.execPath,[...common,...(lora?['--lora',lora]:[]),'--report',report],`hf/game-training-v3/${name}-reserved.log`);
    const result=JSON.parse(fs.readFileSync(report));console.log(JSON.stringify({name,summary:result.summary}));
  });
  const port=3003,log=fs.openSync('hf/game-training-v3/preview.log','a');
  const preview=spawn(process.execPath,['scripts/serve-ui.cjs'],{detached:true,stdio:['ignore',log,log],
    env:{...process.env,UI_PORT:String(port),PREVIEW_LORA:selected.selected.path,PREVIEW_COMMAND_PROMPT:'phone-arcade-v2'}});
  fs.closeSync(log);preview.unref();
  fs.writeFileSync('hf/game-training-v3/preview.json',JSON.stringify({pid:preview.pid,url:`http://localhost:${port}`,adapter:selected.selected.path,epoch:selected.selected.epoch},null,2)+'\n');
  for(let i=0;i<100;i++){try{if((await fetch(`http://localhost:${port}/api/preview`)).ok)break;}catch{}await pause(200);}
  const live=run(process.execPath,['scripts/check-preview-adapter.cjs','docs/benchmarks/game-training-v3-live.json'],
    'hf/game-training-v3/live-checks.log',{...process.env,UI_URL:`http://localhost:${port}`});
  const results=await Promise.allSettled([...evaluations,live]);
  if(results.some(r=>r.status==='rejected'))throw Error(results.filter(r=>r.status==='rejected').map(r=>r.reason.message).join('\n'));
  console.log(JSON.stringify({pass:true,preview:`http://localhost:${port}`,selectedEpoch:selected.selected.epoch}));
}
main().catch(error=>{console.error(error);process.exitCode=1;});
