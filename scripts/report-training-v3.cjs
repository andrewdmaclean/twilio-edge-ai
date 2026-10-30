const fs=require('node:fs'),{isDeepStrictEqual:equal}=require('node:util');
const read=file=>JSON.parse(fs.readFileSync(file));
function counts(rows){
  return {count:rows.length,errors:rows.filter(r=>r.error).length,strict:rows.filter(r=>r.metrics?.strict).length,
    defaultEquivalent:rows.filter(r=>r.metrics?.defaultEquivalent).length,semantic:rows.filter(r=>r.metrics?.semantic).length,
    gameOutcomeEqual:rows.filter(r=>r.metrics?.gameOutcomeEqual).length,
    executionsOnNoActionFixture:rows.filter(r=>r.metrics?.falseExecution).length,
    wrongEffectDespiteActionRequest:rows.filter(r=>r.metrics?.expectedApplied&&r.metrics?.executed&&!r.metrics?.gameOutcomeEqual).length};
}
function main(){
  const target=process.argv[2]||'docs/benchmarks/game-training-v3-comparison.json';if(fs.existsSync(target))throw Error('Report exists');
  const selection=read('hf/game-training-v3/checkpoint-selection.json'),training=read('hf/game-training-v3/full/summary.json');
  const reports={},groups={};
  for(const name of ['base','old-adapter','selected-adapter']){
    const file=`docs/benchmarks/game-training-v3-${name}-reserved.json`,report=read(file);reports[name]={file,model:report.model};
    if(name==='base')reports.reference=report;
    else{
      if(!equal(report.sources,reports.reference.sources)||!equal(report.decoding,reports.reference.decoding)||!equal(report.model.runtime,reports.reference.model.runtime)||!equal(report.model.base,reports.reference.model.base))throw Error('Unmatched comparison');
      if(report.rows.length!==reports.reference.rows.length||report.rows.some((r,i)=>r.fixtureSha256!==reports.reference.rows[i].fixtureSha256))throw Error('Unmatched row context');
    }
    for(const split of ['fresh','blind']){groups[split]??={};groups[split][name]=counts(report.rows.filter(r=>r.split===split));}
  }
  delete reports.reference;
  const live=read('docs/benchmarks/game-training-v3-live.json');
  const result={createdAt:new Date().toISOString(),promptVersion:'phone-arcade-v2',dataset:'hf/game-training-v3',reports,groups,
    selectedEpoch:selection.selected.epoch,selectedAdapter:selection.selected,checkpointPolicy:selection.policy,
    checkpoints:selection.candidates.map(c=>({epoch:c.epoch,score:c.score,report:c.report})),
    training:{epochs:training.epochs,seconds:training.total_seconds,peakMemoryGb:training.peak_mlx_memory_gb,examples:training.train.examples,
      minibatches:training.minibatches,optimizerUpdates:training.optimizer_updates,maxLength:training.max_sequence_length,mlxSeed:training.seed,numpySeed:training.numpy_shuffle_seed},
    live:{pass:live.pass,url:live.url,modelMetadata:live.preview?.modelMetadata},
    notes:['Original 54 reserved fixtures are byte-for-byte unchanged.','Another 100 agent-authored utterances were reserved before training; this is not an independent human study.',
      'Checkpoint selection used only validation; reserved tests were run after selection.','Same compact v2 prompt, grammar, decoder and runtime settings for base/old/new comparisons.',
      'Game effects include runtime grounding checks. Historical v2 game-effect counts used a different calculation and should not be directly compared.',
      'TWILL remains on the original base weights in a separate managed instance; the command adapter is not a TWILL behavior adapter.']};
  fs.writeFileSync(target,JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify({target,groups,selectedEpoch:result.selectedEpoch,live:result.live.pass},null,2));
}
if(require.main===module)main();module.exports={counts};
