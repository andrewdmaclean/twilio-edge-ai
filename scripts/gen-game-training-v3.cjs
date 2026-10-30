// Balanced command coverage and contrast pairs. The prompt stays v2 for a matched data-only comparison.
const fs=require('node:fs');
const {hash,splitFor}=require('./gen-game-training-v2.cjs');
const {previews}=require('../assets/ui/state');
const {buildCommandPrompt}=require('./command-prompt.cjs');
const {VERSION,toolText,finalCompletion}=require('./training-contract.cjs');
const {apply}=require('./preview-game.cjs');
const {normalize}=require('../games/shared/commands');
const canonical=text=>normalize(text).replace(/[^\p{L}\p{N}\s-]/gu,' ').replace(/\s+/g,' ').trim();
const call=(name,args={})=>({name,arguments:args});
const read=split=>fs.readFileSync(`hf/game-training-v2.1/${split}.jsonl`,'utf8').trim().split('\n').map(JSON.parse);
function row(family,state,text,gold,split=splitFor(family)){
  const {messages}=buildCommandPrompt(state.game,text,state,{version:VERSION});
  const result=apply(state,gold);
  return {version:VERSION,task:state.game+'-commands',family,split,state:structuredClone(state),gold,
    expectedApplied:result.applied,expectedDetail:result.detail,messages:[...messages,{role:'assistant',content:toolText(gold)}]};
}
function machine(n=0){
  const state=structuredClone(previews.machine);
  state.parts=state.parts.map(p=>({...p,x:p.x+(n%3)-1}));
  return apply(state,call('place',{part:'fan',relation:'below',anchor:'ball'})).state;
}
function supplement(){
  const rows=[],tank=structuredClone(previews.tanks),question=call('ask_player',{question:'Fire, move, or start a new match?'});
  function family(key,phrases,gold,state=tank){
    phrases.forEach(text=>rows.push(row('v3:'+key,state,text,gold)));
  }
  const starters=['Please','Can you','I would like to','Let us'];
  const restarts=['reset the tank battle','begin the next duel','start a brand new round','restart the battlefield','set up another tank game','give me a fresh battle','reset both tanks','start the fight again','begin a new tank match','clear this match and restart','replay the tank battle','take us back to the beginning','open a fresh tank round','launch another tank duel','reset the score and tanks','begin another battle'];
  restarts.forEach((phrase,i)=>family('restart:'+i,[phrase,...starters.map(s=>s+' '+phrase)],call('new_match')));
  const chat=['How strong is the wind today','What is a firing angle','Why does power matter','How much health do I have','What does the move command do','Explain this battlefield','What is the difference between angle and power','How do I win this game','Why did that shell miss','What happened on the last turn','Tell me the rules for tank movement','How far apart are the tanks','Can you explain the wind indicator','What does the health bar mean','Tell me about TWILL','Who is my opponent'];
  chat.forEach((phrase,i)=>family('tank-chat:'+i,[phrase+'?', 'Before my next move, '+phrase.toLowerCase()+'?'],call('not_a_command')));
  const waits=['hold fire','keep the tank still','pause before my next shot','leave my tank in place','wait for my next instruction','do not fire the cannon','do not move to the right','do not start another match','cancel that shot','stop before you move','I am thinking about my next turn','no action for now'];
  waits.forEach((phrase,i)=>family('tank-wait:'+i,[phrase,'Please '+phrase.toLowerCase()],call('not_a_command')));
  const ambiguous=['Do the next thing','Choose an action for my tank','Make something happen here','Help me make a play','Take some action for me','Do a tank action','I want to act now','Make my tank do something','Use a command for me','I need to do something next'];
  ambiguous.forEach((phrase,i)=>family('tank-clarify:'+i,[phrase,phrase+', please'],question));
  for(let i=0;i<36;i++){
    const angle=(i*13)%91,power=(i*23)%101,direction=i%2?'left':'right',distance=3+(i*11)%93;
    const fam='v3:tank-contrast:'+i;
    for(const [text,gold]of [
      [`Set angle ${angle} and power ${power}, then shoot`,call('fire',{angle,power})],
      [`Would angle ${angle} and power ${power} work well?`,call('not_a_command')],
      [`Should I use angle ${angle}?`,call('not_a_command')],
      [`Aim at ${angle} degrees`,call('fire',{angle,power:null})],
      [`Go ${direction} by ${distance} pixels`,call('move',{direction,distance})],
      [`Back my tank ${distance} pixels to the ${direction}`,call('move',{direction,distance})],
      [`Drive the tank ${direction}`,call('move',{direction,distance:null})],
      [`Travel ${distance} pixels with the tank`,call('move',{direction:null,distance})],
    ])rows.push(row(fam,tank,text,gold));
  }
  const verbs=['Relocate','Put','Position','Shift','Move','Set','Reposition','Place'];
  for(let i=0;i<32;i++){
    const s=machine(i),verb=verbs[i%verbs.length],direction=['up','down','left','right'][Math.floor(i/8)],relation={up:'above',down:'below',left:'left of',right:'right of'}[direction];
    const anchor=i%2?'bucket':'ball',distance=1+i%6,family='v3:machine-contrast:'+i;
    for(const [text,gold]of [
      [`${verb} the fan ${relation} the ${anchor}`,call('place',{part:'fan',relation,anchor})],
      [`${verb} the fan ${direction} by ${distance} cells`,call('adjust',{part:'fan',direction,distance})],
      [`${verb} the fan ${direction}`,call('adjust',{part:'fan',direction,distance:null})],
      [`Would the fan work ${relation} the ${anchor}?`,call('not_a_command')],
      [`Explain why the fan might go ${relation} the ${anchor}`,call('not_a_command')],
    ])rows.push(row(family,s,text,gold));
  }
  const runs=['try out the mechanism','test the machine now','let the contraption go','start the chain reaction','set the machine going','activate this setup','execute the machine simulation','give the setup a trial run','see this machine in motion','switch on the contraption','begin the machine test','run a simulation of this board','start the mechanism now','put this contraption into motion','let this machine operate','make the chain reaction happen'];
  runs.forEach((phrase,i)=>family('machine-run:'+i,[phrase,'Please '+phrase,'Could you '+phrase+'?'],call('run'),machine(i)));
  const machineChat=['How does the fan affect the ball','What is the purpose of this ramp','Explain the bucket objective','Why did the machine fail','What happens when I add a candle','How do trampolines work','What pieces are in the inventory','Could this arrangement work','Tell me what the scissors do','What would happen if I ran this','Where should I place a ramp','What direction is up on this board'];
  machineChat.forEach((phrase,i)=>family('machine-chat:'+i,[phrase+'?','Before editing, '+phrase.toLowerCase()+'?'],call('not_a_command'),machine(i)));
  const removes=['Detach the fan','Lift the fan off this board','Return the fan to the bin','Delete the placed fan','Unplace the fan','Take away that fan','Clear the fan from the setup','Pick the fan back up'];
  removes.forEach((phrase,i)=>family('machine-remove:'+i,[phrase,'Please '+phrase.toLowerCase()],call('remove',{part:'fan'}),machine(i)));
  return rows;
}
function balancedRows(blind=[]){
  const fresh=read('fresh'); // Exact old 54 fixtures, including original context and targets.
  const reserved=new Set([...fresh,...blind].map(r=>r.task+'|'+canonical(finalCompletion(r).input.at(-1).content)));
  const old=read('train').filter(r=>r.task.endsWith('commands'));
  const groups=new Map();
  for(const r of old){const k=r.task+'/'+r.gold.name;groups.set(k,[...(groups.get(k)||[]),r]);}
  const train=[];
  for(const [key,items]of groups){
    const cap=key.endsWith('/adjust')?220:180;
    // Round-robin through complete/missing/rejected strata before capping common tools.
    const strata=new Map();
    for(const r of items){const k=JSON.stringify([Object.entries(r.gold.arguments).filter(([,v])=>v===null).map(([k])=>k),r.expectedApplied]);strata.set(k,[...(strata.get(k)||[]),r]);}
    for(const values of strata.values())values.sort((a,b)=>hash(a.messages).localeCompare(hash(b.messages)));
    let count=0;while(count<Math.min(cap,items.length))for(const values of strata.values())if(values.length&&count<cap){train.push(values.shift());count++;}
  }
  const heldout=['validation','test'].flatMap(split=>read(split).filter(r=>r.task.endsWith('commands')));
  return [...fresh,...blind,...heldout,...train,...supplement()].filter(r=>r.split!=='train'||!reserved.has(r.task+'|'+canonical(finalCompletion(r).input.at(-1).content)));
}
module.exports={balancedRows,supplement,row,machine,canonical};
