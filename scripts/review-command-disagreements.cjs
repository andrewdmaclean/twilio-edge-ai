// Offline review queue only. It neither executes calls nor changes training labels.
const fs=require('node:fs'),{isDeepStrictEqual:equal}=require('node:util');
const {defaultCall}=require('./eval-game-training-v2.cjs');
function disagreements(left,right){
  if(!equal(left.sources,right.sources)||!equal(left.decoding,right.decoding))throw Error('Reports use different fixtures or decoding');
  if(left.rows.length!==right.rows.length)throw Error('Report lengths differ');
  return left.rows.flatMap((a,i)=>{
    const b=right.rows[i];
    if(!a.fixtureSha256||a.fixtureSha256!==b.fixtureSha256)throw Error('Fixture/context mismatch at row '+i);
    if(!a.task.endsWith('commands')||equal(defaultCall(a.call),defaultCall(b.call)))return [];
    return [{status:'needs-review',fixtureSha256:a.fixtureSha256,split:a.split,task:a.task,family:a.family,input:a.input,
      referenceLabel:a.gold,left:{call:a.call,validation:a.validation,metrics:a.metrics},right:{call:b.call,validation:b.validation,metrics:b.metrics},
      reviewedLabel:null,reviewNotes:'Check the original board/context before labelling. Do not copy evaluated holdouts into training.'}];
  });
}
if(require.main===module){
  const [a,b,out]=process.argv.slice(2);if(!a||!b||!out||fs.existsSync(out))throw Error('Usage: node scripts/review-command-disagreements.cjs LEFT.json RIGHT.json NEW-queue.json');
  const left=JSON.parse(fs.readFileSync(a)),right=JSON.parse(fs.readFileSync(b));
  const rows=disagreements(left,right);fs.writeFileSync(out,JSON.stringify({createdAt:new Date().toISOString(),left:a,right:b,sources:left.sources,count:rows.length,rows},null,2)+'\n');console.log(JSON.stringify({out,count:rows.length}));
}
module.exports={disagreements};
