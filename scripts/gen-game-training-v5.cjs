// v5 command data: v4 rebalanced. v4 learned the new skills but regressed plain commands: too many templated
// relative-shot and "move the fan a lot" rows, and too few contrasts ("give the shot power 43" is still fire,
// "back the tank right 6" is still move, "nudge" is 1 cell). Every v3 row is re-rendered with the v3 prompt;
// each phrasing template is one family; the hard-speech fixture and the 154 reserved commands stay held out.
const fs=require('node:fs');
const {hash,splitFor}=require('./gen-game-training-v2.cjs');
const {canonical}=require('./gen-game-training-v3.cjs');
const {previews}=require('../assets/ui/state');
const {buildCommandPrompt}=require('./command-prompt.cjs');
const {VERSION3,toolText,finalCompletion}=require('./training-contract.cjs');
const {apply}=require('./preview-game.cjs');
const call=(name,args={})=>({name,arguments:args});
// Grammar order puts then_run last on place/adjust/remove; v4 targets always carry it.
function withRunFlag(gold){
  if(!['place','adjust','remove'].includes(gold.name))return gold;
  const {then_run,...args}=gold.arguments;
  return call(gold.name,{...args,then_run:then_run??false});
}
function row(family,state,text,gold,split=splitFor(family)){
  const target=withRunFlag(gold),{messages}=buildCommandPrompt(state.game,text,state,{version:VERSION3});
  const result=apply(state,target);
  return {version:VERSION3,task:state.game+'-commands',family,split,state:structuredClone(state),gold:target,
    expectedApplied:result.applied,expectedDetail:result.detail,messages:[...messages,{role:'assistant',content:toolText(target)}]};
}
const read=split=>fs.readFileSync(`hf/game-training-v3/${split}.jsonl`,'utf8').trim().split('\n').map(JSON.parse);
const rerender=r=>row(r.family,r.state,finalCompletion(r).input.at(-1).content,r.gold,r.split);

// Context states: a tank that has fired (45 / 70) and then moved left 20; a board with a placed fan.
function contexts(){
  const fired=apply(previews.tanks,call('fire',{angle:45,power:70})).state;
  const tank={...apply(fired,call('move',{direction:'left',distance:20})).state,lastShots:fired.lastShots};
  const board=apply(previews.machine,call('place',{part:'fan',relation:'below',anchor:'ball'})).state;
  return {tank,board};
}
const SIZES={smidge:[2,['a smidge','a touch','a tad','just a little touch','the tiniest bit']],
  bit:[5,['a bit','a little','slightly','a little bit','somewhat','']],lot:[15,['a lot','way','much','loads','heaps','a ton']]};
// Templates take the size word (possibly empty, meaning "no size given" = a bit).
const SHOT_TEMPLATES=[
  ['power+',w=>`${w} more power`],['power+',w=>`give it ${w} more power`],['power+',w=>`hit it ${w} harder`],['power+',w=>`${w} more oomph`],
  ['power+',w=>`push the power up ${w}`],['power+',w=>`put ${w} more juice on it`],['power+',w=>`fire ${w} stronger this time`],
  ['power-',w=>`${w} less power`],['power-',w=>`ease off ${w}`],['power-',w=>`hit it ${w} softer`],['power-',w=>`back the power off ${w}`],
  ['power-',w=>`${w} gentler this time`],['power-',w=>`dial the power down ${w}`],
  ['angle+',w=>`${w} higher`],['angle+',w=>`aim ${w} higher`],['angle+',w=>`raise the angle ${w}`],['angle+',w=>`lob it ${w} higher`],
  ['angle+',w=>`tilt the barrel up ${w}`],['angle+',w=>`make it ${w} steeper`],
  ['angle-',w=>`${w} lower`],['angle-',w=>`aim ${w} lower`],['angle-',w=>`drop the angle ${w}`],['angle-',w=>`shoot ${w} flatter`],
  ['angle-',w=>`tilt the barrel down ${w}`],['angle-',w=>`bring the angle down ${w}`],
];
const COMBO_TEMPLATES=[[w=>`${w} higher and ${w} more power`,1,1],[w=>`${w} lower but ${w} harder`,-1,1],[w=>`aim ${w} higher and ease off ${w}`,1,-1],[w=>`${w} flatter with ${w} less power`,-1,-1]];
const EXPLICIT=[[n=>`${n} more power`,0,1],[n=>`add ${n} to the power`,0,1],[n=>`raise the angle by ${n}`,1,0],[n=>`${n} degrees higher`,1,0],
  [n=>`drop the power by ${n}`,0,-1],[n=>`${n} less power`,0,-1],[n=>`lower the angle ${n} degrees`,-1,0],[n=>`angle down ${n}`,-1,0]];
const PREFIX=['','ok ','now ','um ','alright, ','can you ','next shot, '];
const REPEAT=['same again','again','do that again','fire the same shot','one more like that','repeat that shot','same settings, fire',
  'copy my last shot','shoot that again','another one just like it','repeat the last shot','same thing again'];
const REVERSE=['no, the other way','go back','undo that move','move back','reverse that','wrong way, go back','back to where I was',
  'drive back the other way','undo my last move','other direction'];
const CLARIFY=['a bit more','more','change it a little','adjust my shot','tweak it','make it better','a little different this time','fix my aim'];
const TANK_CHAT=['should I add more power?','is a higher shot better?','do not change anything','was that too strong?','what if I went the other way?',
  'is the same shot a good idea?','keep the same aim, but wait','why did my last shot miss?'];
const UNDO=['undo','take that back','undo that','put it back how it was','revert the last change','never mind that','oops, undo',
  'cancel that last change','undo the last thing','go back one step'];
const RUN=['and run it','then run the machine','and let it go','then try it','and give it a go','and test it','then start the machine','and set it off'];
const NO_RUN=['but do not run it yet','and wait before running','but hold off on the run'];
// No size word keeps v3's convention: distance null, which the game treats as 1.
const CELLS={none:[null,['']],bit:[1,['a bit','a little','slightly','one notch']],couple:[2,['a couple of cells','a couple spaces','two-ish cells']],
  few:[3,['a few cells','a few spaces','several cells']],lot:[4,['a lot','way','much further','loads']]};
const ADJUST_TEMPLATES=[(d,w)=>`move the fan ${w} ${d}`,(d,w)=>`shift the fan ${w} ${d}`,(d,w)=>`push the fan ${w} to the ${d}`,(d,w)=>`slide the fan ${d} ${w}`];
const MACHINE_CHAT=['should I undo that?','what happens if I run it now?','would the ramp work better there?','is undo allowed?','do not run it yet','what did my last change do?'];

function newRows(){
  const {tank,board}=contexts(),rows=[];
  const add=(family,state,text,gold)=>rows.push(row('v4:'+family,state,text.replace(/\s+/g,' ').trim(),gold));
  SHOT_TEMPLATES.forEach(([kind,t],i)=>{for(const [size,[n,all]] of Object.entries(SIZES))[all[i%all.length],all[(i+1)%all.length]].forEach((w,j)=>{
    const value=(kind.endsWith('-')?-1:1)*(w?n:5),angle=kind.startsWith('angle')?value:0,power=kind.startsWith('power')?value:0;
    add(`shot:${i}`,tank,PREFIX[(i+j)%PREFIX.length]+t(w),call('adjust_shot',{angle_change:angle,power_change:power}));});});
  COMBO_TEMPLATES.forEach(([t,a,p],i)=>{for(const [n,words] of Object.values(SIZES))words.filter(Boolean).slice(0,2).forEach(w=>add(`combo:${i}`,tank,t(w),call('adjust_shot',{angle_change:a*n,power_change:p*n})));});
  EXPLICIT.forEach(([t,a,p],i)=>[7,12,20].forEach(n=>add(`explicit:${i}`,tank,t(n),call('adjust_shot',{angle_change:a*n,power_change:p*n}))));
  const N=[14,28,43,61,86];
  [n=>`give the shot power ${n}`,n=>`use ${n} power`,n=>`set the power to ${n}`,n=>`power ${n} please`,n=>`fire with ${n} power`].forEach((t,i)=>N.forEach(n=>add(`abs-power:${i}`,tank,t(n),call('fire',{angle:null,power:n}))));
  [n=>`aim at ${n} degrees`,n=>`set the angle to ${n}`,n=>`angle ${n}`].forEach((t,i)=>[12,33,48,71].forEach(n=>add(`abs-angle:${i}`,tank,t(n),call('fire',{angle:n,power:null}))));
  [n=>`fire at ${n} degrees with power ${n+21}`,n=>`angle ${n} power ${n+9}`].forEach((t,i)=>[20,35,50].forEach(n=>add(`abs-both:${i}`,tank,t(n),call('fire',{angle:n,power:i?n+9:n+21}))));
  [(d,n)=>`back the tank ${d} ${n}`,(d,n)=>`back up ${n} pixels to the ${d}`,(d,n)=>`shift my tank toward the ${d} for ${n} pixels`,(d,n)=>`roll ${n} to the ${d}`].forEach((t,i)=>[['left',15],['right',6],['left',40],['right',25]].forEach(([d,n])=>add(`abs-move:${i}`,tank,t(d,n),call('move',{direction:d,distance:n}))));
  ['move my tank','drive the tank','let the tank roll','reposition my tank'].forEach((t,i)=>add(`move-unsure:${i}`,tank,t,call('move',{direction:null,distance:null})));
  ['let the cannon fire now','fire','shoot now','take the shot','open fire'].forEach((t,i)=>add(`fire-unsure:${i}`,tank,t,call('fire',{angle:null,power:null})));
  REPEAT.forEach((t,i)=>PREFIX.slice(0,3).forEach(p=>add(`repeat:${i}`,tank,p+t,call('repeat_shot'))));
  REVERSE.forEach((t,i)=>PREFIX.slice(0,3).forEach(p=>add(`reverse:${i}`,tank,p+t,call('reverse_move'))));
  CLARIFY.forEach((t,i)=>['',' please'].forEach(s=>add(`clarify:${i}`,tank,t+s,call('ask_player',{question:'More angle or more power?'}))));
  TANK_CHAT.forEach((t,i)=>add(`tank-chat:${i}`,tank,t,call('not_a_command')));
  UNDO.forEach((t,i)=>['','please ','actually, '].forEach(p=>add(`undo:${i}`,board,p+t,call('undo'))));
  const places=[['ramp','below','ball'],['trampoline','left of','bucket'],['ramp','above','bucket'],['trampoline','below','fan']];
  places.forEach(([part,relation,anchor],i)=>{
    RUN.forEach(r=>add(`run-place:${i}`,board,`put the ${part} ${relation} the ${anchor} ${r}`,call('place',{part,relation,anchor,then_run:true})));
    NO_RUN.forEach(r=>add(`norun-place:${i}`,board,`put the ${part} ${relation} the ${anchor} ${r}`,call('place',{part,relation,anchor,then_run:false})));
  });
  ['left','right','up','down'].forEach((d,i)=>RUN.slice(0,4).forEach(r=>add(`run-adjust:${i}`,board,`move the fan ${d} ${r}`,call('adjust',{part:'fan',direction:d,distance:null,then_run:true}))));
  RUN.slice(0,5).forEach((r,i)=>add('run-remove',board,`take the fan out ${r}`,call('remove',{part:'fan',then_run:true})));
  const DIRS=['left','right','up','down'];
  ADJUST_TEMPLATES.forEach((t,i)=>{let k=i;for(const [n,words] of Object.values(CELLS))words.forEach(w=>{const d=DIRS[k++%4];add(`cells:${i}`,board,t(d,w),call('adjust',{part:'fan',direction:d,distance:n,then_run:false}));});});
  // Small-move verbs mean the default size (null = 1 cell), however they are phrased.
  ['nudge the fan','give the fan a small push','bump the fan','inch the fan','tap the fan'].forEach((v,i)=>DIRS.forEach(d=>add(`small:${i}`,board,`${v} ${d}`,call('adjust',{part:'fan',direction:d,distance:null,then_run:false}))));
  // place stays place: a part next to an anchor is not an adjust.
  [['scissors','left of','balloon'],['trampoline','right of','ramp'],['ramp','above','bucket'],['fan','below','ramp'],['ramp','left of','bucket']].forEach(([part,relation,anchor],i)=>
    ['place the','put the','set the','position the'].forEach(v=>add(`place-contrast:${i}`,board,`${v} ${part} ${relation} the ${anchor}`,call('place',{part,relation,anchor,then_run:false}))));
  MACHINE_CHAT.forEach((t,i)=>add(`machine-chat:${i}`,board,t,call('not_a_command')));
  return rows;
}
function rowsV4(hard=[]){
  const old=['fresh','blind','validation','test','train'].flatMap(split=>read(split).map(rerender));
  const hardRows=hard.map(h=>row(h.family,h.state,h.text,h.gold,'hard'));
  const reserved=new Set([...old.filter(r=>['fresh','blind'].includes(r.split)),...hardRows].map(r=>r.task+'|'+canonical(finalCompletion(r).input.at(-1).content)));
  return [...old,...hardRows,...newRows()].filter(r=>r.split!=='train'||!reserved.has(r.task+'|'+canonical(finalCompletion(r).input.at(-1).content)));
}
module.exports={rowsV4,newRows,row,withRunFlag};
