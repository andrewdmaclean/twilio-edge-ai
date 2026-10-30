// Write hf/game-training-v6: train/validation/test by template family, plus the reserved regression sets (fresh,
// blind: the 154 commands never trained on) and the separately written hard-speech set.
const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto');
const {rowsV4}=require('./gen-game-training-v6.cjs');
const hardRows=require('./fixtures/granite-command-hard-v4.cjs');
const {canonical}=require('./gen-game-training-v3.cjs');
const {finalCompletion,VERSION4}=require('./training-contract.cjs');
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const SPLITS=['fresh','blind','hard','test','validation','train'];
function prepare(rows){
  const splits=Object.fromEntries(SPLITS.map(s=>[s,[]])),families=new Map(),seen=new Map(),dropped={};
  for(const r of rows){if(families.has(r.family)&&families.get(r.family)!==r.split)throw Error('Family crosses splits: '+r.family);families.set(r.family,r.split);}
  // As in v3: phrases from the reserved sets never appear in training (validation/test differ by template family).
  const held=new Set(rows.filter(r=>['fresh','blind','hard'].includes(r.split)).map(r=>r.task+'|'+canonical(finalCompletion(r).input.at(-1).content)));
  for(const split of SPLITS)for(const r of rows.filter(r=>r.split===split)){
    const {input,target}=finalCompletion(r),key=r.task+'|'+JSON.stringify(input);
    if(split==='train'&&held.has(r.task+'|'+canonical(input.at(-1).content))){dropped.trainHeldOutPhrase=(dropped.trainHeldOutPhrase||0)+1;continue;}
    if(seen.has(key)){if(seen.get(key)!==target)throw Error('Conflicting labels: '+input.at(-1).content);dropped[split]=(dropped[split]||0)+1;continue;}
    seen.set(key,target);splits[split].push(r);
  }
  return {splits,dropped};
}
function main(){
  const out=process.argv[2]||'hf/game-training-v6';if(fs.existsSync(out))throw Error('Choose a new dataset directory');
  // v6 dropped vague cell sizes, so hard cases that expected 2-4 cells with no number now expect null (1 cell).
  const hard=hardRows().map(h=>h.gold.name==='adjust'&&[2,3,4].includes(h.gold.arguments.distance)&&!/\d/.test(h.text)
    ?{...h,gold:{...h.gold,arguments:{...h.gold.arguments,distance:null}},respecified:'cell sizes dropped in v6'}:h);
  console.error('hard cases respecified:',hard.filter(h=>h.respecified).map(h=>h.text).join(' | '));
  const {splits,dropped}=prepare(rowsV4(hard));
  const manifest={version:VERSION4,datasetVersion:'commands-v6',createdAt:new Date().toISOString(),dropped,splits:{},sourceHashes:{}};
  fs.mkdirSync(path.join(out,'commands'),{recursive:true});
  for(const [split,rows]of Object.entries(splits)){
    const bytes=rows.map(r=>JSON.stringify(r)).join('\n')+'\n';
    fs.writeFileSync(path.join(out,split+'.jsonl'),bytes);fs.writeFileSync(path.join(out,'commands',split+'.jsonl'),bytes);
    if(split==='validation')fs.writeFileSync(path.join(out,'commands','valid.jsonl'),bytes);
    const coverage={};for(const r of rows){const key=r.task+'/'+r.gold.name;coverage[key]=(coverage[key]||0)+1;}
    manifest.splits[split]={rows:rows.length,sha256:sha(bytes),coverage};
  }
  for(const file of ['scripts/gen-game-training-v6.cjs','scripts/prepare-game-training-v6.cjs','scripts/fixtures/granite-command-hard-v4.cjs','scripts/training-contract.cjs','scripts/preview-game.cjs','games/shared/tools.js','games/shared/grammars.js'])
    manifest.sourceHashes[file]=sha(fs.readFileSync(file));
  fs.writeFileSync(path.join(out,'manifest.json'),JSON.stringify(manifest,null,2)+'\n');
  console.log(JSON.stringify({out,dropped,splits:Object.fromEntries(Object.entries(manifest.splits).map(([k,v])=>[k,v.rows]))}));
}
if(require.main===module)main();module.exports={prepare};
