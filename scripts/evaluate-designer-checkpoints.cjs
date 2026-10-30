// Convert each designer epoch and score it on validation requests only; the test split is kept for the final report.
const fs=require('node:fs'),path=require('node:path'),{spawn}=require('node:child_process'),{createHash}=require('node:crypto');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
// Accepted = simulator-verified and matches the request. Designs copied verbatim from training do not count.
function score(report){
  if(report.split!=='validation'||!report.rows.length)throw Error('Selection must use validation only');
  const s=report.rows.flatMap(r=>r.samples),fresh=s.filter(x=>x.accepted&&!x.copied);
  return {requests:report.rows.length,designs:s.length,acceptedNew:fresh.length,accepted:s.filter(x=>x.accepted).length,
    distinctAccepted:new Set(fresh.map(x=>x.raw)).size,parsed:s.filter(x=>x.parsed).length};
}
function choose(c){
  return [...c].sort((a,b)=>b.score.acceptedNew-a.score.acceptedNew||b.score.distinctAccepted-a.score.distinctAccepted||a.epoch-b.epoch)[0];
}
async function run(cmd,args,log){const fd=fs.openSync(log,'a');try{await new Promise((ok,no)=>{const p=spawn(cmd,args,{stdio:['ignore',fd,fd]});p.once('error',no);p.once('exit',c=>c===0?ok():no(Error(cmd+' exited '+c+'; see '+log)));});}finally{fs.closeSync(fd);}}
async function main(){
  const a=process.argv.slice(2),get=(k,d)=>{const i=a.indexOf('--'+k);return i<0?d:a[i+1];};
  const data=get('data','hf/puzzle-training-v5.1'),runtime=get('runtime'),limit=get('limit','150'),full=path.join(data,'full');if(!runtime)throw Error('--runtime required');
  const index=path.join(data,'checkpoint-selection.json');if(fs.existsSync(index))throw Error('Selection exists');
  const plan=JSON.parse(fs.readFileSync(path.join(full,'plan.json'))),candidates=[],t0=Date.now();
  for(let epoch=1;epoch<=plan.epochs;epoch++){
    const ckpt=path.join(full,String(epoch*plan.minibatches_per_epoch).padStart(7,'0')+'_adapters.safetensors');let size=-1;
    for(;;){if(Date.now()-t0>4*3600e3)throw Error('Timed out');if(fs.existsSync(ckpt)){const s=fs.statSync(ckpt).size;if(s>0&&s===size)break;size=s;}await sleep(5000);}
    const mlx=path.join(data,`epoch-${epoch}-mlx`),peft=path.join(data,`epoch-${epoch}-peft`),gguf=path.join(data,`epoch-${epoch}.gguf`);
    const report=`docs/benchmarks/designer-v5-epoch-${epoch}-validation.json`,log=path.join(data,`epoch-${epoch}-evaluation.log`);
    fs.mkdirSync(mlx);fs.copyFileSync(ckpt,path.join(mlx,'adapters.safetensors'));fs.copyFileSync(path.join(full,'adapter_config.json'),path.join(mlx,'adapter_config.json'));
    await run('.venv/bin/python',['scripts/convert-mlx-granite-lora.py',mlx,'--output',peft],log);
    await run('bash',['scripts/convert-granite-lora.sh',peft,gguf],log);
    await run(process.execPath,['scripts/eval-puzzle-designer.cjs','--runtime',runtime,'--data',data,'--split','validation','--samples','3','--limit',limit,'--lora',gguf,'--report',report],log);
    candidates.push({epoch,gguf,sha256:createHash('sha256').update(fs.readFileSync(gguf)).digest('hex'),report,score:score(JSON.parse(fs.readFileSync(report)))});
    fs.writeFileSync(path.join(data,'checkpoint-progress.json'),JSON.stringify(candidates,null,2)+'\n');console.log(JSON.stringify(candidates.at(-1)));
  }
  const selected=choose(candidates),dest=path.join(data,'selected.gguf');fs.copyFileSync(selected.gguf,dest);
  fs.writeFileSync(index,JSON.stringify({policy:'Most accepted validation designs not copied from training; then distinct accepted; then earlier epoch. Test split excluded.',candidates,selected:{...selected,path:dest}},null,2)+'\n');
  console.log(JSON.stringify({selected}));
}
if(require.main===module)main().catch(e=>{console.error(e);process.exitCode=1;});
module.exports={score,choose};
