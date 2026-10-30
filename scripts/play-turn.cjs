const {randomUUID}=require('node:crypto');
const {apply}=require('./preview-game.cjs');
const {resolveShot,resolveMove}=require('../games/tanks/match');
const {check}=require('../games/shared/commands');
const {TOOLS}=require('../games/shared/tools');
const {generatorPuzzle}=require('./puzzle-designer.cjs');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
// Model and clock are injected so turn ordering and failure recovery can be tested independently.
// opponent:false stops after the player's move (phase 'opponent-thinking'); a hosted game runs opponentTurn() in a
// separate call so each stays under the 10 s Function limit.
async function playTurn({state,call,model,publish,wait=sleep,now=Date.now,opponent:runOpponent=true}) {
  const outcome=apply(state,call);
  const emit=(s,text,label)=>publish({state:s,activity:text?{game:s.game,text:text.slice(0,200),label}:undefined});
  if(!outcome.applied){emit(state,outcome.detail,'COMMAND FEEDBACK');return outcome;}
  async function present(before,result) {
    if(!result.animation){emit(result.state,result.detail,'GAME UPDATE');return result.state;}
    const motion={...result.animation,id:randomUUID(),startedAt:now()+120};
    const visual=structuredClone(before);
    visual.motion=motion;
    const actor=motion.actor;
    if(motion.kind==='shot') {
      visual.players[actor].angle=result.state.players[actor].angle;
      visual.phase=actor===0?'player-shot':'opponent-shot';
      visual.title=actor===0?'Your shot is away!':'TWILL fires back!';
      visual.detail='Watch the shell. Damage resolves on impact.';
    } else if(motion.kind==='move') {
      visual.phase=actor===0?'player-move':'opponent-move';visual.title=actor===0?'On the move.':'TWILL is repositioning.';visual.detail='Finding a better firing position.';
    } else {
      visual.phase='machine-running';visual.title='Here goes nothing…';visual.detail='The machine is running.';
      delete visual.simulation;
    }
    emit(visual,visual.title,motion.kind==='machine'?'SIMULATION':'IN MOTION');
    await wait(motion.duration+120+(motion.kind==='shot'?300:0));
    const settled={...result.state,motion};
    emit(settled,result.detail,motion.kind==='machine'?(settled.simulation.won?'PUZZLE SOLVED':'TRY AGAIN'):motion.kind==='move'?'MOVE':'IMPACT');
    return settled;
  }
  // A solved level moves straight on to the next one: generated, simulator-verified, harder as levels go up.
  function nextLevel(solved) {
    const level=solved.level+1,next=generatorPuzzle(level);
    if(!next){const s={...solved,phase:'ready',detail:'The next level could not be generated. Run this one again.'};emit(s,s.detail,'GAME UPDATE');return {state:s};}
    const s={...next.state,detail:'Place parts, then say “run the machine”.'};
    emit(s,`Level ${level}. Get the ball into the bucket.`,'NEW LEVEL');
    return {state:s};
  }
  let s=await present(state,outcome);
  if(s.game==='machine'&&call.name==='run'&&s.simulation?.won)return {...outcome,...nextLevel(s)};
  if(s.game!=='tanks'||call.name==='new_match'||s.winner)return {...outcome,state:s};
  s={...s,phase:'opponent-thinking',title:'TWILL is deciding its next move.',detail:'Your rival is choosing a move and a reply…'};
  // The previous reply belongs to the previous turn, so hide it while a new one is generated.
  delete s.opponent;
  emit(s,null);
  if(!runOpponent)return {...outcome,state:s};
  const turn=await opponentTurn({state:s,model,publish,wait,now});
  return {...outcome,...turn,detail:`${outcome.detail} ${turn.detail}`};
}
// TWILL's reply to a state in phase 'opponent-thinking'.
async function opponentTurn({state,model,publish,wait=sleep,now=Date.now}) {
  let s=state;
  const emit=(st,text,label)=>publish({state:st,activity:text?{game:st.game,text:text.slice(0,200),label}:undefined});
  const present=async(before,result)=>{
    if(!result.animation){emit(result.state,result.detail,'GAME UPDATE');return result.state;}
    const motion={...result.animation,id:randomUUID(),startedAt:now()+120},visual=structuredClone(before),actor=motion.actor;
    visual.motion=motion;
    if(motion.kind==='shot'){visual.players[actor].angle=result.state.players[actor].angle;visual.phase='opponent-shot';visual.title='TWILL fires back!';visual.detail='Watch the shell. Damage resolves on impact.';}
    else {visual.phase='opponent-move';visual.title='TWILL is repositioning.';visual.detail='Finding a better firing position.';}
    emit(visual,visual.title,'IN MOTION');
    await wait(motion.duration+120+(motion.kind==='shot'?300:0));
    const settled={...result.state,motion};
    emit(settled,result.detail,motion.kind==='move'?'MOVE':'IMPACT');
    return settled;
  };
  let opponent;
  try {
    opponent=await model.opponent(s);
    if(check(opponent?.call,TOOLS['tanks-commands']).kind!=='call'||!['fire','move'].includes(opponent.call.name)||typeof opponent.reply!=='string'||opponent.reply.length>200)throw new Error('TWILL returned an invalid action or reply.');
  } catch(error) {
    s={...s,phase:'ready',title:'Your turn.',detail:'TWILL could not choose a valid move. Your turn continues.',opponent:{source:'unavailable',reply:error.message.slice(0,200)}};
    emit(s,s.detail,'OPPONENT ERROR');
    return {state:s,opponent:{error:error.message},detail:'TWILL is unavailable; your turn.'};
  }
  s={...s,opponent:{source:'bot',reply:opponent.reply}};
  emit(s,opponent.reply,'TWILL');
  await wait(500);
  const reply=opponent.call.name==='fire'?resolveShot(s,1,opponent.call.arguments):resolveMove(s,1,opponent.call.arguments);
  s=await present(s,reply);
  s.opponentHistory=[...(s.opponentHistory||[]),{call:structuredClone(opponent.call),round:s.round,shooterX:s.players[1].x,targetX:s.players[0].x,wind:s.wind,...(opponent.call.name==='fire'?s.lastShots[1]:{})}].slice(-6);
  s.round++;s.phase=s.winner?'finished':'ready';
  if(!s.winner){s.title='Your turn.';s.detail=`${reply.detail} Text your next move.`;}
  emit(s,null);
  return {state:s,opponent,detail:reply.detail};
}
// One spoken command can hold two steps ("put the ramp under the ball and run it"): the change, then a run.
function expandCalls(call){
  if(!call?.arguments?.then_run)return [call];
  const {then_run,...args}=call.arguments;
  return [{name:call.name,arguments:args},{name:'run',arguments:{}}];
}
// Play every step of a command in order; stop at the first step that cannot be applied.
async function playCommand({state,call,...rest}){
  let outcome={state,applied:false,detail:''};
  for(const step of expandCalls(call)){
    outcome=await playTurn({...rest,state:outcome.state,call:step});
    if(!outcome.applied)break;
  }
  return outcome;
}
module.exports={playTurn,opponentTurn,playCommand,expandCalls};
