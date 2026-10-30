// Shared offline acceptance boundary for the first supported generation task.
// Returning valid JSON alone never installs a puzzle in the playable room.
const {previews,PARTS,validateSnapshot}=require('../assets/ui/state');
const {apply}=require('./preview-game.cjs');
const {simulate}=require('../games/machine/physics');
function puzzleState(puzzle){
  if(!puzzle||puzzle.goal!==previews.machine.goal||!Array.isArray(puzzle.fixed)||!Array.isArray(puzzle.bin))return null;
  if(puzzle.fixed.length<2||puzzle.fixed.length>30||puzzle.bin.length<1||puzzle.bin.length>30)return null;
  if(puzzle.fixed.filter(p=>p?.part==='ball').length!==1||puzzle.fixed.filter(p=>p?.part==='bucket').length!==1)return null;
  if(puzzle.fixed.some(p=>!p||!PARTS.includes(p.part)||!Number.isInteger(p.x)||!Number.isInteger(p.y)||p.x<0||p.x>20||p.y<0||p.y>12))return null;
  if(new Set(puzzle.fixed.map(p=>p.x+','+p.y)).size!==puzzle.fixed.length)return null;
  if(puzzle.bin.some(p=>!PARTS.includes(p)||['ball','bucket'].includes(p)))return null;
  const state={...structuredClone(previews.machine),parts:structuredClone(puzzle.fixed),fixedCount:puzzle.fixed.length,bin:[...puzzle.bin],goal:puzzle.goal};
  return validateSnapshot(state)?state:null;
}
function verifyPuzzle(puzzle,witness){
  let state=puzzleState(puzzle);
  if(!state)return {valid:false,reason:'Unsupported or malformed ball-to-bucket puzzle.'};
  if(simulate(state.parts).won)return {valid:false,reason:'The initial board already wins.'};
  if(!Array.isArray(witness)||witness.length<1||witness.length>16)return {valid:false,reason:'An executable solution witness is required.'};
  for(const call of witness){
    if(!['place','adjust','remove'].includes(call?.name))return {valid:false,reason:'Witness steps must be actual board edits.'};
    const result=apply(state,call);
    if(!result.applied)return {valid:false,reason:result.detail};
    state=result.state;
  }
  const solution=simulate(state.parts);
  return solution.won?{valid:true,initialWon:false,solutionWon:true,steps:witness.length,state}:{valid:false,reason:'The solution witness does not win.'};
}
module.exports={puzzleState,verifyPuzzle};
