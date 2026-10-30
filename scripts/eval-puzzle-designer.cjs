// Sample several designs per held-out request; report parse/verify/request-fit/novelty. Base and adapter use the
// same prompts, grammar, temperature and seeds.
const fs=require('node:fs'),{createHash}=require('node:crypto');
const {createModel}=require('./preview-model.cjs');
const {parse,verify,format}=require('./machine-puzzles.cjs');
const {grammar,matchesRequest}=require('./puzzle-designer.cjs');
const {finalCompletion}=require('./training-contract.cjs');
async function main(){
  const a=process.argv.slice(2),get=(k,d)=>{const i=a.indexOf('--'+k);return i<0?d:a[i+1];};
  const report=get('report'),data=get('data','hf/puzzle-training-v5'),split=get('split','validation'),samples=Number(get('samples','3'));
  if(!report||fs.existsSync(report))throw Error('Supply a new --report');
  const bytes=fs.readFileSync(`${data}/${split}.jsonl`),rows=bytes.toString().trim().split('\n').map(JSON.parse).slice(0,Number(get('limit','Infinity')));
  const train=new Set(fs.readFileSync(`${data}/train.jsonl`,'utf8').trim().split('\n').map(l=>JSON.parse(l).messages.at(-1).content));
  const model=createModel({runtime:get('runtime'),loraPath:get('lora'),context:2048,gpuLayers:Number(get('gpu-layers','99')),logPath:report+'.server.log'});
  const out={createdAt:new Date().toISOString(),data,split,source:createHash('sha256').update(bytes).digest('hex'),samples,temperature:.8,rows:[]};
  const tally=()=>{const s=out.rows.flatMap(r=>r.samples),n=k=>s.filter(x=>x[k]).length;
    return {requests:out.rows.length,designs:s.length,parsed:n('parsed'),valid:n('valid'),fitsRequest:n('fits'),validAndFits:n('accepted'),
      copiedFromTraining:n('copied'),distinctAccepted:new Set(s.filter(x=>x.accepted).map(x=>x.raw)).size,
      requestsWithAnAcceptedDesign:out.rows.filter(r=>r.samples.some(x=>x.accepted)).length,
      reasons:s.reduce((m,x)=>(x.reason&&(m[x.reason]=(m[x.reason]||0)+1),m),{})};};
  const save=()=>{out.model=model.metadata;out.summary=tally();fs.writeFileSync(report,JSON.stringify(out,null,2)+'\n');};
  try{
    for(const row of rows){
      const request={answer:row.puzzle.solution.map(p=>p.part),spares:row.puzzle.bin.length-row.puzzle.solution.length},result={family:row.family,difficulty:row.difficulty,request:finalCompletion(row).input.at(-1).content,samples:[]};
      for(let i=0;i<samples;i++){
        const raw=await model.complete({messages:finalCompletion(row).input,grammar:grammar(),nPredict:140,temperature:.8,seed:350+i});
        const puzzle=parse(raw),check=puzzle?verify(puzzle,{requireEveryPart:true}):{valid:false,reason:'unparsed'},fits=matchesRequest(puzzle,request);
        result.samples.push({raw,parsed:Boolean(puzzle),valid:check.valid,reason:check.reason,fits,accepted:check.valid&&fits,copied:train.has(raw)});
      }
      out.rows.push(result);save();if(out.rows.length%10===0)console.log(JSON.stringify(out.summary));
    }
  }finally{save();model.close();}
  console.log(JSON.stringify(out.summary,null,2));
}
main().catch(e=>{console.error(e);process.exitCode=1;});
