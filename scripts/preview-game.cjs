const { previews } = require('../assets/ui/state');
const { newTerrain,resolveShot,resolveMove }=require('../games/tanks/match');
const { simulate }=require('../games/machine/physics');
const { check } = require('../games/shared/commands');
const { TOOLS } = require('../games/shared/tools');
function apply(state, call) {
  const s=structuredClone(state), task=s.game==='tanks'?'tanks-commands':'machine-commands';
  const validation=check(call,TOOLS[task]);
  if(validation.kind!=='call')return {state:s,detail:validation.question||'No game command detected.',applied:false};
  const a=call.arguments;let detail,animation;
  delete s.motion;delete s.simulation;
  if(s.game==='tanks') {
    s.terrain ||= newTerrain();
    if(call.name==='new_match')return {state:structuredClone(previews.tanks),detail:'New match. Your turn!',applied:true};
    if(s.players.some(p=>p.health===0))return {state:state,detail:'Match complete. Ask for a new match.',applied:false};
    if(call.name==='fire')return resolveShot(s,0,a);
    return resolveMove(s,0,a);
  } else {
    if(call.name==='run') {
      const simulation=simulate(s.parts);
      if(!simulation.frames.length)return {state:state,detail:simulation.reason,applied:false};
      s.simulation={won:simulation.won,reason:simulation.reason,elapsed:simulation.elapsed};
      animation={kind:'machine',frames:simulation.frames,duration:simulation.elapsed};
      detail=simulation.reason;s.title=simulation.won?'A beautiful chain reaction!':'Adjust it. Try it again.';
    } else if(call.name==='place') {
      const anchor=s.parts.find(p=>p.part===a.anchor),index=s.bin.indexOf(a.part);
      const existing=s.parts.findIndex((p,i)=>i>=(s.fixedCount??previews.machine.parts.length)&&p.part===a.part);
      if(!anchor)return {state:state,detail:`There is no ${a.anchor} on the board.`,applied:false};
      if(index<0&&existing<0)return {state:state,detail:`No movable ${a.part} is available. Fixed puzzle parts cannot move.`,applied:false};
      if(index<0&&s.parts[existing]===anchor)return {state:state,detail:'Choose another part as the anchor.',applied:false};
      const offsets={'above':[0,-2],'below':[0,2],'left of':[-3,0],'right of':[3,0]},[dx,dy]=offsets[a.relation];
      const x=anchor.x+dx,y=anchor.y+dy;
      if(x<0||x>20||y<0||y>12||s.parts.some((p,i)=>i!==(index<0?existing:-1)&&p.x===x&&p.y===y))return {state:state,detail:'That position is outside the board or occupied.',applied:false};
      if(index>=0){s.parts.push({part:a.part,x,y});s.bin.splice(index,1);}else {s.parts[existing].x=x;s.parts[existing].y=y;}
      detail=`${index>=0?'Placed':'Moved'} ${a.part} ${a.relation} the ${a.anchor}.`;
    } else if(call.name==='adjust') {
      const index=s.parts.findIndex((p,i)=>i>=(s.fixedCount??previews.machine.parts.length)&&p.part===a.part);
      if(index<0)return {state:state,detail:`There is no movable ${a.part}. Place it from the bin first; fixed parts cannot move.`,applied:false};
      const distance=a.distance??1,offsets={left:[-1,0],right:[1,0],up:[0,-1],down:[0,1]},[dx,dy]=offsets[a.direction];
      const x=s.parts[index].x+dx*distance,y=s.parts[index].y+dy*distance;
      if(x<0||x>20||y<0||y>12||s.parts.some((p,i)=>i!==index&&p.x===x&&p.y===y))return {state:state,detail:'That position is outside the board or occupied.',applied:false};
      s.parts[index].x=x;s.parts[index].y=y;detail=`Moved the ${a.part} ${a.direction} ${distance} cell${distance===1?'':'s'}.`;
    } else if(call.name==='remove') {
      const fixed=s.fixedCount??previews.machine.parts.length,index=s.parts.findIndex((p,i)=>i>=fixed&&p.part===a.part);
      if(index<0)return {state:state,detail:`No movable ${a.part} is on the board. Initial puzzle parts are fixed.`,applied:false};
      s.bin.push(s.parts[index].part);s.parts.splice(index,1);detail=`Removed ${a.part}.`;
    }
  }
  s.phase='ready';s.status='preview';if(call.name!=='run')s.title=s.game==='machine'?'Build your chain reaction.':'Your move.';s.detail=detail;
  return {state:s,detail,applied:true,animation};
}
module.exports={apply};
