// Matched current-contract evaluation. Historical benchmarks remain in eval-granite-games.cjs.
const fs=require('node:fs');
const path=require('node:path');
const {isDeepStrictEqual:equal}=require('node:util');
const {createHash}=require('node:crypto');
const {createModel}=require('./preview-model.cjs');
const {buildCommandPrompt}=require('./command-prompt.cjs');
const {buildOpponentPrompt,opponentPrompt,validateOpponentPlan,failedShots}=require('./opponent-prompt.cjs');
const {VERSION,finalCompletion}=require('./training-contract.cjs');
const {apply}=require('./preview-game.cjs');
const {resolveShot,resolveMove}=require('../games/tanks/match');
const {check}=require('../games/shared/commands');
const {TOOLS}=require('../games/shared/tools');
const {replyProblems}=require('./twill-metrics.cjs');

function defaultCall(call) {
  if(!call)return null;
  const result=structuredClone(call);
  if(result.name==='adjust')result.arguments.distance??=1;
  // then_run absent, null and false all mean "don't run".
  if(['place','adjust','remove'].includes(result.name)){if(!result.arguments.then_run)delete result.arguments.then_run;}
  return result;
}
function commandMetrics(row,result) {
  const tools=TOOLS[row.task],actual=result.call,gold=row.gold;
  const intended=apply(row.state,gold),outcome=actual&&result.validation.kind==='call'?apply(row.state,actual):{state:row.state,applied:false};
  const canonical=defaultCall(actual),expected=defaultCall(gold);
  const semantic=equal(canonical,expected)||(actual?.name==='ask_player'&&gold.name==='ask_player'&&typeof actual.arguments?.question==='string'&&actual.arguments.question.length>0);
  return {completeToolCall:Boolean(actual),schemaAccepted:actual?check(actual,tools).kind==='call':false,
    strict:equal(actual,gold),defaultEquivalent:equal(canonical,expected),semantic,
    runtimeKind:result.validation.kind,expectedKind:check(gold,tools).kind,
    expectedApplied:intended.applied,applied:outcome?.applied??false,
    gameOutcomeEqual:outcome?outcome.applied===intended.applied&&equal(outcome.state,intended.state):false,
    falseExecution:!intended.applied&&result.validation.kind==='call'&&Boolean(outcome?.applied),
    // Runtime grounding can reject a syntactically valid call before it reaches apply().
    executed:result.validation.kind==='call'&&Boolean(outcome?.applied)};
}
function opponentMetrics(row,plan) {
  const state=row.state,observation=buildOpponentPrompt(state).observation;
  const legal=validateOpponentPlan(plan,state);
  const repeatsFailed=plan?.name==='fire'&&failedShots(state).some(s=>equal(s,plan.arguments));
  const shot=observation.lastShot;
  const correctionApplicable=plan?.name==='fire'&&shot?.damage===0&&Number.isFinite(shot.miss)&&shot.shooterX===observation.yourX&&shot.targetX===observation.targetX&&plan.arguments.angle===shot.angle;
  const correctDirection=correctionApplicable?(shot.miss<0?plan.arguments.power>shot.power:plan.arguments.power<shot.power):null;
  const claimsOutcome=typeof plan?.reply==='string'&&/\b(i (hit|won)|you (lost|lose)|direct hit|got you|victory|bullseye)\b/i.test(plan.reply);
  const result=legal?(plan.name==='fire'?resolveShot(state,1,plan.arguments):resolveMove(state,1,plan.arguments)):null;
  return {legal,action:plan?.name??null,repeatsFailed,correctionApplicable,correctDirection,
    replyHasOutcomeClaim:claimsOutcome,replyWithinTenWords:typeof plan?.reply==='string'&&plan.reply.trim().split(/\s+/).length<=10,
    replyHasCompletedMovementClaim:typeof plan?.reply==='string'&&/\b(you are now|you've moved|you have moved|i have moved|i moved|i am now)\b/i.test(plan.reply),
    completed:result?.applied??false,damage:plan?.name==='fire'&&legal?result.state.lastShots[1].damage:0,
    replyConsistent:replyProblems(plan,observation).length===0,actionTypeMatchesTeacher:plan?.name===row.gold.name,
    exactTeacherAction:equal(plan&&{name:plan.name,arguments:plan.arguments},{name:row.gold.name,arguments:row.gold.arguments})};
}
function summarize(rows) {
  const groups={};
  for(const row of rows) {
    const key=row.split+'/'+row.task,g=groups[key]??={count:0};g.count++;
    for(const [name,value] of Object.entries(row.metrics||{}))if(typeof value==='boolean')g[name]=(g[name]||0)+Number(value);
    if(row.metrics?.action)g['action_'+row.metrics.action]=(g['action_'+row.metrics.action]||0)+1;
    if(row.error)g.errors=(g.errors||0)+1;
  }
  return groups;
}
async function main() {
  const argv=process.argv.slice(2),get=(key,fallback)=>{const i=argv.indexOf('--'+key);return i<0?fallback:argv[i+1];};
  if(argv.includes('--help')){console.log('node scripts/eval-game-training-v2.cjs --report NEW.json [--lora adapter.gguf] [--data hf/game-training-v2.1] [--split validation,fresh] [--tasks commands,opponent] [--limit N per task/split] [--runtime llama-server]');return;}
  const data=get('data','hf/game-training-v2.1'),report=get('report');
  if(!report||fs.existsSync(report))throw new Error('Supply a new --report path; existing reports are preserved.');
  const tasks=get('tasks','commands').split(','),splits=get('split','validation,fresh').split(','),limit=Number(get('limit','Infinity'));
  const sources={},selected=[];
  for(const split of splits) {
    const file=path.join(data,split+'.jsonl'),bytes=fs.readFileSync(file);sources[file]=createHash('sha256').update(bytes).digest('hex');
    const counts={};
    for(const row of bytes.toString().trim().split('\n').map(JSON.parse)) {
      if(!(row.task.endsWith('commands')&&tasks.includes('commands'))&&!(row.task.startsWith('opponent')&&tasks.includes('opponent')))continue;
      counts[row.task]=(counts[row.task]||0)+1;if(counts[row.task]<=limit)selected.push({...row,split});
    }
  }
  // Command prompts follow the dataset's version (all rows of one dataset share it); --prompt-version overrides.
  const commandVersion=get('prompt-version',selected.find(r=>r.task.endsWith('commands'))?.version||VERSION);
  const model=createModel({runtime:get('runtime'),loraPath:get('lora'),promptVersion:commandVersion,context:2048,threads:Number(get('threads','1')),gpuLayers:Number(get('gpu-layers','0')),logPath:report+'.server.log'});
  const output={createdAt:new Date().toISOString(),version:commandVersion,data,sources,decoding:{commandTemperature:0,opponentTemperature:.45,seed:350},rows:[]};
  fs.mkdirSync(path.dirname(report),{recursive:true});
  const save=()=>{output.model=model.metadata;output.summary=summarize(output.rows);fs.writeFileSync(report,JSON.stringify(output,null,2)+'\n');};
  for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>{output.interrupted=true;save();model.close();process.exit(130);});
  try {
    for(const row of selected) {
      const before=performance.now(),result={split:row.split,task:row.task,family:row.family,
        fixtureSha256:createHash('sha256').update(JSON.stringify(row)).digest('hex'),input:finalCompletion(row).input.at(-1).content,gold:row.gold};
      try {
        if(row.task.endsWith('commands')) {
          const prompt=buildCommandPrompt(row.state.game,result.input,row.state,{version:commandVersion});
          if(!equal(prompt.messages,finalCompletion(row).input))throw new Error('Runtime/dataset prompt mismatch');
          const inference=await model.infer(row.state.game,result.input,row.state);
          Object.assign(result,{raw:inference.raw,call:inference.call,validation:inference.validation,metrics:commandMetrics(row,inference)});
        } else {
          const prompt=opponentPrompt(row.state,row.promptVersion||'legacy');
          if(!equal(prompt.messages,finalCompletion(row).input))throw new Error('Opponent prompt mismatch');
          result.raw=await model.complete({messages:prompt.messages,grammar:prompt.grammar,nPredict:120,temperature:.45});
          let plan;try{plan=JSON.parse(result.raw);}catch{}
          result.plan=plan;result.metrics=opponentMetrics(row,plan);
        }
      }catch(error){result.error=error.message;}
      result.ms=Math.round(performance.now()-before);output.rows.push(result);save();
      if(output.rows.length%25===0)console.log(JSON.stringify({done:output.rows.length,total:selected.length,summary:output.summary}));
    }
    console.log(JSON.stringify(output.summary,null,2));
  } finally {save();model.close();}
}
if(require.main===module)main().catch(error=>{console.error(error);process.exitCode=1;});
module.exports={commandMetrics,opponentMetrics,summarize,defaultCall};
