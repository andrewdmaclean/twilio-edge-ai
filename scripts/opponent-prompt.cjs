// TWILL sees observations and its own past results, never simulated future shots.
function failedShots(state) {
  const self=state.players[1],target=state.players[0],history=state.opponentHistory||[];
  const attempts=history.filter(h=>h.call?.name==='fire'&&h.damage===0).map(h=>({...h,...h.call.arguments}));
  if(state.lastShots?.[1]?.damage===0)attempts.push(state.lastShots[1]);
  return attempts.filter(h=>h.shooterX===self.x&&h.targetX===target.x&&(h.wind??state.wind)===state.wind)
    .filter((h,i,all)=>all.findIndex(n=>n.angle===h.angle&&n.power===h.power)===i)
    .map(({angle,power})=>({angle,power}));
}
function validateOpponentPlan(plan,state) {
  if(!plan||typeof plan.reply!=='string'||plan.reply.length<4||plan.reply.length>80)return false;
  const a=plan.arguments;
  if(!a||typeof a!=='object')return false;
  if(plan.name==='fire')return Number.isInteger(a.angle)&&a.angle>=0&&a.angle<=90&&Number.isInteger(a.power)&&a.power>=0&&a.power<=100&&!failedShots(state).some(s=>s.angle===a.angle&&s.power===a.power);
  if(plan.name==='move') {
    if(!['left','right'].includes(a.direction)||!Number.isInteger(a.distance)||a.distance<10||a.distance>100)return false;
    const x=state.players[1].x,other=state.players[0].x;
    return a.direction==='left'?x>other+80:x<850;
  }
  return false;
}
function buildOpponentPrompt(state) {
  const self=state.players[1],target=state.players[0];
  const observation={
    targetDistance:Math.round(Math.abs(target.x-self.x)),targetDirection:target.x<self.x?'left':'right',
    targetHeightDifference:Math.round(self.y-target.y),wind:state.wind,
    yourHealth:self.health,opponentHealth:target.health,
    yourX:self.x,targetX:target.x,lastShot:state.lastShots?.[1]||null,
    incomingShot:state.lastShots?.[0]||null,
    recentActions:(state.opponentHistory||[]).slice(-6),
    knownFailedShots:failedShots(state),
    movement:{left:Math.max(0,Math.floor(self.x-target.x-80)),right:Math.max(0,Math.floor(850-self.x))},
  };
  const system='You are TWILL, a playful toy tank opponent. Choose ONE action: fire OR move. Return JSON with name, arguments, reply. Fire arguments: angle (0-90 degrees above horizontal) and power (0-100). Move arguments: direction (left or right) and distance (10-100 pixels). The cannon points toward the opponent automatically. If incoming shots hurt you, consider moving to dodge. After moving, consider firing from your new position. Learn from shot feedback: negative miss means short (increase power); positive miss means long (decrease power). Do not repeat a known failed angle/power at unchanged positions. Positive wind pushes right. Positive target height is higher. Choose your own action; there is no precomputed solution. Write a playful first-person reply BEFORE acting, at most ten words. Never claim a hit or win.';
  const lit=JSON.stringify,quote=lit('"'),failed=observation.knownFailedShots;
  const numeric=values=>values.map(n=>lit(String(n))).join(' | ');
  const rules=[`root ::= fire | move`];
  if(failed.length) {
    // Exclude only observed failed pairs, not shots predicted by a simulator.
    const choices=[];
    const affected=[...new Set(failed.map(s=>s.angle))];
    const safe=Array.from({length:91},(_,i)=>i).filter(angle=>!affected.includes(angle));
    if(safe.length) {
      choices.push('untried');
      rules.push(`untried ::= ${lit('{"name": "fire", "arguments": {"angle": ')} (${numeric(safe)}) ${lit(', "power": ')} power ${lit('}, "reply": ')} text "}"`);
    }
    for(const angle of affected) {
      const powers=Array.from({length:101},(_,i)=>i).filter(power=>!failed.some(s=>s.angle===angle&&s.power===power));
      if(powers.length){choices.push(`shot${angle}`);rules.push(`shot${angle} ::= ${lit('{"name": "fire", "arguments": {"angle": '+angle+', "power": ')} (${numeric(powers)}) ${lit('}, "reply": ')} text "}"`);}
    }
    rules.push(`fire ::= ${choices.join(' | ')}`);
  } else {
    rules.push(`fire ::= ${lit('{"name": "fire", "arguments": {"angle": ')} angle ${lit(', "power": ')} power ${lit('}, "reply": ')} text "}"`);
  }
  const directions=[];
  if(observation.movement.left>0)directions.push(lit('"left"'));
  if(observation.movement.right>0)directions.push(lit('"right"'));
  rules[0]=`root ::= fire${directions.length?' | move':''}`;
  if(directions.length)rules.push(`move ::= ${lit('{"name": "move", "arguments": {"direction": ')} (${directions.join(' | ')}) ${lit(', "distance": ')} distance ${lit('}, "reply": ')} text "}"`);
  rules.push(`angle ::= ${numeric(Array.from({length:91},(_,i)=>i))}`,`power ::= ${numeric(Array.from({length:101},(_,i)=>i))}`,`distance ::= ${numeric(Array.from({length:91},(_,i)=>i+10))}`,`text ::= ${quote} [a-zA-Z0-9 .,!?'-]{4,80} ${quote}`);
  const messages=[{role:'system',content:system},
    {role:'user',content:'Your last shot: angle 45 power 75, landed 100 px long, 0 damage. You were hit for 35 damage. Recent action: fire. Choose a different action or correct the miss.'},
    {role:'assistant',content:'{"name": "move", "arguments": {"direction": "left", "distance": 30}, "reply": "Time for a change of scenery!"}'},
    {role:'user',content:'Your previous action was move left 30. Last shot: angle 45 power 75, landed 100 px long. You are ready to fire from your new position.'},
    {role:'assistant',content:'{"name": "fire", "arguments": {"angle": 45, "power": 65}, "reply": "A little less oomph this time!"}'},
    {role:'user',content:JSON.stringify(observation)+'\nChoose fire or move using this turn history. Correct misses or reposition; do not keep repeating an unsuccessful action.'}];
  return {observation,messages,grammar:rules.join('\n')};
}
module.exports={buildOpponentPrompt,validateOpponentPlan,failedShots};

// Notebook prompt (twill-notebook-v1): the same observed facts, as short plain lines a 350M model can read.
// Nothing here is simulated; every line restates an observation. Output format and grammar are unchanged.
const NOTEBOOK_SYSTEM='You are TWILL, a playful toy tank opponent. Read your notebook and choose ONE action. '
  +'Return JSON with name, arguments, reply. fire: angle 0-90, power 0-100. move: direction left or right, distance 10-100. '
  +'Short means add power; long means less power. If you were just hit where you stand, move. Never repeat a failed shot. '
  +'The reply is what you say before acting: playful, first person, at most ten words, matching the action. Never claim a hit or win.';
function describeShot(s){
  const result=s.hit?`hit for ${s.damage} damage`:s.miss<0?`${-s.miss} px short`:s.miss>0?`${s.miss} px long`:'right on target';
  return `angle ${s.angle}, power ${s.power}, ${result}${!s.hit&&s.damage>0?` (${s.damage} damage)`:''}`;
}
function buildTwillNotebook(state){
  const legacy=buildOpponentPrompt(state),o=legacy.observation,last=o.recentActions.at(-1);
  const here=[...o.recentActions.filter(h=>h.call?.name==='fire').map(h=>({...h,...h.call.arguments})),...(o.lastShot?[o.lastShot]:[])]
    .filter((s,i,all)=>Number.isFinite(s.miss)&&s.shooterX===o.yourX&&s.targetX===o.targetX&&(s.wind??o.wind)===o.wind
      &&all.findIndex(t=>t.angle===s.angle&&t.power===s.power&&t.shooterX===s.shooterX&&t.targetX===s.targetX)===i);
  const lines=[`Target: ${o.targetDistance} px ${o.targetDirection}, ${Math.abs(o.targetHeightDifference)} px ${o.targetHeightDifference>=0?'higher':'lower'}. Wind: ${o.wind===0?'calm':`${Math.abs(o.wind)} ${o.wind>0?'right':'left'}`}.`,
    `Health: you ${o.yourHealth}, player ${o.opponentHealth}.`];
  const inc=o.incomingShot;
  lines.push('Incoming: '+(!inc?'none yet.':inc.damage>0?(inc.targetX===o.yourX&&inc.shooterX===o.targetX?`the player's last shot hit you here for ${inc.damage} damage.`:'the player hit you at an earlier position.'):"the player's last shot missed you."));
  lines.push('Your last action: '+(!last?'none yet.':last.call.name==='move'?`move ${last.call.arguments.direction} ${last.call.arguments.distance}.`:'fire.'));
  if(here.length){
    const latest=here.at(-1),same=here.filter(s=>s.angle===latest.angle);
    const nearest=xs=>xs.length?xs.reduce((a,b)=>Math.abs(b.miss)<Math.abs(a.miss)?b:a):null;
    lines.push(`Last shot from here: ${describeShot(latest)}.`);
    const short=nearest(same.filter(s=>!s.hit&&s.miss<0)),long=nearest(same.filter(s=>!s.hit&&s.miss>0)),hit=here.find(s=>s.hit);
    if(short)lines.push(`Closest short here: ${describeShot(short)}.`);
    if(long)lines.push(`Closest long here: ${describeShot(long)}.`);
    if(hit)lines.push(`A hit from here: angle ${hit.angle}, power ${hit.power}.`);
    lines.push(`Shots from here at angle ${latest.angle}: ${same.length}.`);
  } else if(o.lastShot&&Number.isFinite(o.lastShot.miss)){
    lines.push(`No shots from this spot yet. Last shot, ${Math.abs(o.lastShot.targetX-o.lastShot.shooterX)} px away: ${describeShot(o.lastShot)}.`);
  } else lines.push('No shots yet.');
  if(o.knownFailedShots.length)lines.push('Failed here, do not repeat: '+o.knownFailedShots.map(s=>`${s.angle}/${s.power}`).join(', ')+'.');
  lines.push(`Room to move: left ${o.movement.left} px, right ${o.movement.right} px.`);
  return {observation:o,messages:[{role:'system',content:NOTEBOOK_SYSTEM},{role:'user',content:'Notebook:\n'+lines.join('\n')}],grammar:legacy.grammar,version:'twill-notebook-v1'};
}
function opponentPrompt(state,version='legacy'){
  if(version==='twill-notebook-v1')return buildTwillNotebook(state);
  if(version!=='legacy')throw new Error('Unknown TWILL prompt version: '+version);
  return buildOpponentPrompt(state);
}
module.exports.buildTwillNotebook=buildTwillNotebook;
module.exports.opponentPrompt=opponentPrompt;
