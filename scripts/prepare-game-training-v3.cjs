const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto');
const {balancedRows,canonical}=require('./gen-game-training-v3.cjs');
const blindRows=require('./fixtures/granite-command-blind-v3.cjs');
const {finalCompletion,VERSION}=require('./training-contract.cjs');
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
function prepare(rows){
  const splits={fresh:[],blind:[],test:[],validation:[],train:[]},families=new Map(),seen=new Map(),dropped={};
  const reserved=new Set(rows.filter(r=>['fresh','blind'].includes(r.split)).map(r=>r.task+'|'+canonical(finalCompletion(r).input.at(-1).content)));
  for(const r of rows){if(families.has(r.family)&&families.get(r.family)!==r.split)throw Error('Family crosses splits');families.set(r.family,r.split);}
  for(const split of Object.keys(splits))for(const r of rows.filter(r=>r.split===split)){
    const {input,target}=finalCompletion(r),key=r.task+'|'+JSON.stringify(input);
    if(split==='train'&&reserved.has(r.task+'|'+canonical(input.at(-1).content)))continue;
    if(seen.has(key)){if(seen.get(key)!==target)throw Error('Conflicting labels: '+input.at(-1).content);dropped[split]=(dropped[split]||0)+1;continue;}
    seen.set(key,target);splits[split].push(r);
  }
  return {splits,dropped};
}
function main(){
  const out=process.argv[2]||'hf/game-training-v3';if(fs.existsSync(out))throw Error('Choose a new dataset directory');
  const {splits,dropped}=prepare(balancedRows(blindRows()));
  const manifest={version:VERSION,datasetVersion:'balanced-commands-v3',createdAt:new Date().toISOString(),seed:350,dropped,splits:{},sourceHashes:{},frozenSource:'hf/game-training-v2.1/fresh.jsonl'};
  fs.mkdirSync(path.join(out,'commands'),{recursive:true});
  for(const [split,rows]of Object.entries(splits)){
    const bytes=rows.map(r=>JSON.stringify(r)).join('\n')+'\n';
    fs.writeFileSync(path.join(out,split+'.jsonl'),bytes);fs.writeFileSync(path.join(out,'commands',split+'.jsonl'),bytes);
    if(split==='validation')fs.writeFileSync(path.join(out,'commands','valid.jsonl'),bytes);
    const coverage={};for(const r of rows){const key=r.task+'/'+r.gold.name;coverage[key]=(coverage[key]||0)+1;}
    manifest.splits[split]={rows:rows.length,sha256:sha(bytes),families:[...new Set(rows.map(r=>r.family))],coverage};
  }
  for(const file of ['scripts/gen-game-training-v3.cjs','scripts/prepare-game-training-v3.cjs','scripts/fixtures/granite-command-blind-v3.cjs','scripts/training-contract.cjs','scripts/command-prompt.cjs','scripts/preview-game.cjs','assets/ui/state.js','games/shared/tools.js'])manifest.sourceHashes[file]=sha(fs.readFileSync(file));
  fs.writeFileSync(path.join(out,'manifest.json'),JSON.stringify(manifest,null,2)+'\n');
  console.log(JSON.stringify({out,splits:Object.fromEntries(Object.entries(manifest.splits).map(([k,v])=>[k,{rows:v.rows,coverage:v.coverage}]))},null,2));
}
if(require.main===module)main();module.exports={prepare};
