// Convert each TWILL epoch and score it on validation turns only; reserved test turns and matches are not used.
const fs=require('node:fs'),path=require('node:path'),{spawn}=require('node:child_process'),{createHash}=require('node:crypto');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
function score(report){
  const rows=report.rows;if(!rows.length||rows.some(r=>r.split!=='validation'))throw Error('Selection must use validation only');
  const n=k=>rows.filter(r=>r.metrics?.[k]===true).length;
  return {count:rows.length,errors:rows.filter(r=>r.error||!r.metrics?.legal).length,actionType:n('actionTypeMatchesTeacher'),
    replyConsistent:n('replyConsistent'),correctDirection:n('correctDirection'),correctionApplicable:n('correctionApplicable'),exact:n('exactTeacherAction')};
}
function choose(c){
  const valid=c.filter(x=>x.score.errors===0);if(!valid.length)throw Error('No clean checkpoint');
  return [...valid].sort((a,b)=>(b.score.actionType+b.score.replyConsistent)-(a.score.actionType+a.score.replyConsistent)||b.score.exact-a.score.exact||a.epoch-b.epoch)[0];
}
async function run(cmd,args,log){const fd=fs.openSync(log,'a');try{await new Promise((ok,no)=>{const p=spawn(cmd,args,{stdio:['ignore',fd,fd]});p.once('error',no);p.once('exit',c=>c===0?ok():no(Error(cmd+' exited '+c+'; see '+log)));});}finally{fs.closeSync(fd);}}
async function main(){
  const a=process.argv.slice(2),get=(k,d)=>{const i=a.indexOf('--'+k);return i<0?d:a[i+1];};
  const data=get('data','hf/twill-training-v4'),runtime=get('runtime'),full=path.join(data,'full');if(!runtime)throw Error('--runtime required');
  const index=path.join(data,'checkpoint-selection.json');if(fs.existsSync(index))throw Error('Selection exists');
  const plan=JSON.parse(fs.readFileSync(path.join(full,'plan.json'))),candidates=[],t0=Date.now();
  for(let epoch=1;epoch<=plan.epochs;epoch++){
    const ckpt=path.join(full,String(epoch*plan.minibatches_per_epoch).padStart(7,'0')+'_adapters.safetensors');let size=-1;
    for(;;){if(Date.now()-t0>4*3600e3)throw Error('Timed out');if(fs.existsSync(ckpt)){const s=fs.statSync(ckpt).size;if(s>0&&s===size)break;size=s;}await sleep(5000);}
    const mlx=path.join(data,`epoch-${epoch}-mlx`),peft=path.join(data,`epoch-${epoch}-peft`),gguf=path.join(data,`epoch-${epoch}.gguf`);
    const report=`docs/benchmarks/${path.basename(data)}-epoch-${epoch}-validation-metal.json`,log=path.join(data,`epoch-${epoch}-evaluation.log`);
    fs.mkdirSync(mlx);fs.copyFileSync(ckpt,path.join(mlx,'adapters.safetensors'));fs.copyFileSync(path.join(full,'adapter_config.json'),path.join(mlx,'adapter_config.json'));
    await run('.venv/bin/python',['scripts/convert-mlx-granite-lora.py',mlx,'--output',peft],log);
    await run('bash',['scripts/convert-granite-lora.sh',peft,gguf],log);
    await run(process.execPath,['scripts/eval-game-training-v2.cjs','--runtime',runtime,'--data',data,'--split','validation','--tasks','opponent','--gpu-layers','99','--lora',gguf,'--report',report],log);
    candidates.push({epoch,gguf,sha256:createHash('sha256').update(fs.readFileSync(gguf)).digest('hex'),report,score:score(JSON.parse(fs.readFileSync(report)))});
    fs.writeFileSync(path.join(data,'checkpoint-progress.json'),JSON.stringify(candidates,null,2)+'\n');console.log(JSON.stringify(candidates.at(-1)));
  }
  const selected=choose(candidates),dest=path.join(data,'selected.gguf');fs.copyFileSync(selected.gguf,dest);
  fs.writeFileSync(index,JSON.stringify({policy:'Most validation turns where the action type matches the teacher plus consistent replies; then exact match; then earlier epoch. Test split and matches excluded.',candidates,selected:{...selected,path:dest}},null,2)+'\n');
  console.log(JSON.stringify({selected}));
}
if(require.main===module)main().catch(e=>{console.error(e);process.exitCode=1;});
module.exports={score,choose};
