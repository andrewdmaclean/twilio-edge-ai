// Convert/evaluate each saved epoch, select by development validation only, preserve every checkpoint.
const fs=require('node:fs'),path=require('node:path'),{spawn}=require('node:child_process');
const {createHash}=require('node:crypto');
const hash=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function score(report){
  if(!report.rows.length||report.rows.some(r=>r.split!=='validation'))throw Error('Selection must use validation only');
  return {count:report.rows.length,errors:report.rows.filter(r=>r.error).length,
    semantic:report.rows.filter(r=>r.metrics?.semantic).length,strict:report.rows.filter(r=>r.metrics?.strict).length,
    defaultEquivalent:report.rows.filter(r=>r.metrics?.defaultEquivalent).length,
    falseExecution:report.rows.filter(r=>r.metrics?.falseExecution).length,
    wrongEffect:report.rows.filter(r=>r.metrics?.expectedApplied&&r.metrics?.executed&&!r.metrics?.gameOutcomeEqual).length};
}
function choose(candidates){
  const valid=candidates.filter(c=>c.score.errors===0);if(!valid.length)throw Error('No complete valid checkpoint evaluation');
  if(valid.some(c=>c.score.count!==valid[0].score.count))throw Error('Unequal validation counts');
  return [...valid].sort((a,b)=>b.score.semantic-a.score.semantic||
    (a.score.falseExecution+a.score.wrongEffect)-(b.score.falseExecution+b.score.wrongEffect)||b.score.strict-a.score.strict||a.epoch-b.epoch)[0];
}
async function run(command,args,log){
  const fd=fs.openSync(log,'a');
  try{await new Promise((resolve,reject)=>{const child=spawn(command,args,{stdio:['ignore',fd,fd]});child.once('error',reject);child.once('exit',code=>code===0?resolve():reject(Error(command+' exited '+code+'; see '+log)));});}finally{fs.closeSync(fd);}
}
async function main(){
  const argv=process.argv.slice(2),get=(key,fallback)=>{const i=argv.indexOf('--'+key);return i<0?fallback:argv[i+1];};
  const data=get('data','hf/game-training-v3'),runtime=get('runtime'),full=path.join(data,'full');
  if(!runtime)throw Error('--runtime llama-server is required');
  const index=path.join(data,'checkpoint-selection.json');if(fs.existsSync(index))throw Error('Selection already exists');
  const plan=JSON.parse(fs.readFileSync(path.join(full,'plan.json'))),candidates=[];
  const starting=Date.now();
  for(let epoch=1;epoch<=plan.epochs;epoch++){
    const iteration=epoch*plan.minibatches_per_epoch,checkpoint=path.join(full,String(iteration).padStart(7,'0')+'_adapters.safetensors');
    let size=-1;
    for(;;){
      if(Date.now()-starting>4*3600_000)throw Error('Timed out waiting for checkpoint');
      if(fs.existsSync(checkpoint)){const next=fs.statSync(checkpoint).size;if(next>0&&next===size)break;size=next;}
      await sleep(2000);
    }
    const mlx=path.join(data,'epoch-'+epoch+'-mlx'),peft=path.join(data,'epoch-'+epoch+'-peft'),gguf=path.join(data,'epoch-'+epoch+'.gguf');
    const report=`docs/benchmarks/game-training-v3-epoch-${epoch}-validation.json`,log=path.join(data,`epoch-${epoch}-evaluation.log`);
    fs.mkdirSync(mlx);fs.copyFileSync(checkpoint,path.join(mlx,'adapters.safetensors'));fs.copyFileSync(path.join(full,'adapter_config.json'),path.join(mlx,'adapter_config.json'));
    await run('.venv/bin/python',['scripts/convert-mlx-granite-lora.py',mlx,'--output',peft],log);
    await run('bash',['scripts/convert-granite-lora.sh',peft,gguf],log);
    await run(process.execPath,['scripts/eval-game-training-v2.cjs','--runtime',runtime,'--data',data,'--split','validation','--tasks','commands','--gpu-layers','99','--lora',gguf,'--report',report],log);
    const result=JSON.parse(fs.readFileSync(report));
    if(candidates.length&&JSON.stringify(result.sources)!==JSON.stringify(candidates[0].sources))throw Error('Validation fixtures changed');
    candidates.push({epoch,iteration,gguf,sha256:hash(gguf),report,sources:result.sources,score:score(result)});
    fs.writeFileSync(path.join(data,'checkpoint-progress.json'),JSON.stringify(candidates,null,2)+'\n');console.log(JSON.stringify(candidates.at(-1)));
  }
  const selected=choose(candidates),selectedPath=path.join(data,'selected.gguf');if(fs.existsSync(selectedPath))throw Error('Selected adapter already exists');
  fs.copyFileSync(selected.gguf,selectedPath);
  const result={selectedAt:new Date().toISOString(),policy:'Highest validation semantic accuracy; ties prefer fewer wrong executed actions, then strict accuracy, then earlier epoch. Reserved/fresh/blind/test excluded.',candidates,selected:{...selected,path:selectedPath}};
  fs.writeFileSync(index,JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify({selected:result.selected}));
}
if(require.main===module)main().catch(error=>{console.error(error);process.exitCode=1;});
module.exports={score,choose};
