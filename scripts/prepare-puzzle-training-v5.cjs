// Versioned puzzle-designer dataset; every row is re-verified before it is written.
const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto');
const {generate,VERSION}=require('./gen-puzzle-training-v5.cjs');
const {parse,verify}=require('./machine-puzzles.cjs');
const sha=b=>createHash('sha256').update(b).digest('hex');
function main(){
  const out=process.argv[2]||'hf/puzzle-training-v5',count=Number(process.argv[3]||5000);
  if(fs.existsSync(out))throw Error('Choose a new dataset directory');
  const rows=generate({count}),splits={train:[],validation:[],test:[]},owner=new Map();
  for(const r of rows){
    if(owner.has(r.family)&&owner.get(r.family)!==r.split)throw Error('Family crosses splits');owner.set(r.family,r.split);
    const check=verify(parse(r.messages.at(-1).content),{requireEveryPart:true});if(!check.valid)throw Error('Unverified row: '+check.reason);
    splits[r.split].push(r);
  }
  const manifest={version:VERSION,createdAt:new Date().toISOString(),seed:5,splits:{},sourceHashes:{}};
  fs.mkdirSync(path.join(out,'designer'),{recursive:true});
  for(const [split,list]of Object.entries(splits)){
    const bytes=list.map(r=>JSON.stringify(r)).join('\n')+'\n';
    fs.writeFileSync(path.join(out,split+'.jsonl'),bytes);fs.writeFileSync(path.join(out,'designer',(split==='validation'?'valid':split)+'.jsonl'),bytes);
    const by=k=>list.reduce((m,r)=>(m[k(r)]=(m[k(r)]||0)+1,m),{});
    manifest.splits[split]={rows:list.length,sha256:sha(bytes),families:new Set(list.map(r=>r.family)).size,difficulty:by(r=>r.difficulty),answers:by(r=>r.puzzle.solution.map(p=>p.part).sort().join('+'))};
  }
  for(const f of ['scripts/gen-puzzle-training-v5.cjs','scripts/prepare-puzzle-training-v5.cjs','scripts/machine-puzzles.cjs','games/machine/physics.js','scripts/preview-game.cjs'])manifest.sourceHashes[f]=sha(fs.readFileSync(f));
  fs.writeFileSync(path.join(out,'manifest.json'),JSON.stringify(manifest,null,2)+'\n');console.log(JSON.stringify(manifest.splits,null,2));
}
main();
