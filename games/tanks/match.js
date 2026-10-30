// Match simulation. Uses the same integration constants as training ballistics.
const { GRAVITY, SPEED_PER_POWER, WIND_ACCEL, describeMiss } = require('./physics');
const STEP=5;
function newTerrain() {
  const anchors=[[0,294],[170,280],[420,354],[725,261],[900,296]];
  return Array.from({length:181},(_,i)=>{
    const x=i*STEP;let n=0;while(n<anchors.length-2&&x>anchors[n+1][0])n++;
    const [a,b]=[anchors[n],anchors[n+1]],t=(x-a[0])/(b[0]-a[0]);
    return a[1]+(b[1]-a[1])*(1-Math.cos(t*Math.PI))/2;
  });
}
function terrainAt(terrain,x) {
  const q=Math.max(0,Math.min(180,x/STEP)),i=Math.floor(q),f=q-i;
  return terrain[i]*(1-f)+(terrain[Math.min(180,i+1)]*f);
}
function traceShot(state,actor,angle,power) {
  const terrain=state.terrain||newTerrain(),shooter=state.players[actor],target=state.players[1-actor];
  const dir=Math.sign(target.x-shooter.x)||1,rad=angle*Math.PI/180;
  let x=shooter.x+dir*39*Math.cos(rad),y=shooter.y-31-39*Math.sin(rad);
  let vx=dir*power*SPEED_PER_POWER*Math.cos(rad),vy=-power*SPEED_PER_POWER*Math.sin(rad);
  const path=[[x,y]];let hitTank=false;
  for(let tick=0;tick<600;tick++) {
    vx+=state.wind*WIND_ACCEL;vy+=GRAVITY;
    const px=x,py=y;let impact=false;
    // Substeps prevent fast shells tunnelling through tanks or steep terrain.
    const steps=Math.max(1,Math.ceil(Math.hypot(vx,vy)/3));
    for(let sub=1;sub<=steps;sub++) {
      x=px+vx*sub/steps;y=py+vy*sub/steps;
      if(Math.abs(x-target.x)<28&&y>=target.y-29&&y<=target.y+16){hitTank=true;impact=true;break;}
      if(x<0||x>900||y>=terrainAt(terrain,x)){impact=true;break;}
    }
    path.push([x,y]);if(impact)break;
  }
  const impact=path.at(-1),miss=Math.round((impact[0]-target.x)*dir);
  const distance=hitTank?0:Math.hypot(impact[0]-target.x,impact[1]-(target.y+8));
  const damage=hitTank?35:Math.max(0,Math.round(30*(1-distance/65)));
  return {path,impact,damage,miss,hitTank};
}
function resolveShot(state,actor,{angle,power}) {
  const s=structuredClone(state);s.terrain ||= newTerrain();
  const shot=traceShot(s,actor,angle,power),target=s.players[1-actor];
  s.players[actor].angle=angle;target.health=Math.max(0,target.health-shot.damage);
  const selfDistance=Math.hypot(shot.impact[0]-s.players[actor].x,shot.impact[1]-(s.players[actor].y+8));
  const selfDamage=Math.max(0,Math.round(30*(1-selfDistance/65)));
  s.players[actor].health=Math.max(0,s.players[actor].health-selfDamage);
  const [ix,iy]=shot.impact;
  if(ix>=0&&ix<=900&&iy>=terrainAt(s.terrain,ix)-30) {
    for(let i=0;i<s.terrain.length;i++) {
      const d=(i*STEP-ix)/32;if(Math.abs(d)<1)s.terrain[i]=Math.min(382,s.terrain[i]+20*Math.sqrt(1-d*d));
    }
  }
  for(const player of s.players)player.y=terrainAt(s.terrain,player.x)-18;
  s.lastShots ||= [null,null];s.lastShots[actor]={angle,power,miss:shot.miss,damage:shot.damage,hit:shot.hitTank,targetX:target.x,shooterX:s.players[actor].x,wind:s.wind};
  s.winner=s.players.every(p=>p.health===0)?'draw':s.players[0].health===0?'opponent':s.players[1].health===0?'you':null;
  s.phase=s.winner?'finished':'ready';
  const owner=actor===0?'You':'TWILL';
  const detail=`${owner}: angle ${angle}, power ${power} — ${shot.hitTank?'direct hit':describeMiss(shot.miss)}. ${shot.damage} damage.${selfDamage?` ${selfDamage} self damage.`:''}${s.winner?` ${s.winner==='draw'?'A draw!':s.winner==='you'?'You win!':'TWILL wins. Say “new match” to try again.'}`:''}`;
  s.title=s.winner?(s.winner==='draw'?'A spectacular draw.':s.winner==='you'?'You win!':'TWILL wins this round.'):'Your turn.';s.detail=detail;
  return {state:s,detail,applied:true,animation:{kind:'shot',actor,path:shot.path,impact:shot.impact,damage:shot.damage,duration:Math.max(850,Math.min(1800,shot.path.length*20))}};
}
function resolveMove(state,actor,{direction,distance}) {
  const s=structuredClone(state);s.terrain ||= newTerrain();delete s.motion;
  const player=s.players[actor],other=s.players[1-actor],start=player.x;
  const min=actor===0?50:other.x+80,max=actor===0?other.x-80:850;
  player.x=Math.max(min,Math.min(max,start+(direction==='left'?-distance:distance)));
  player.y=terrainAt(s.terrain,player.x)-18;
  const count=Math.max(2,Math.ceil(Math.abs(player.x-start)/5));
  const path=Array.from({length:count},(_,i)=>{const x=start+(player.x-start)*i/(count-1);return [x,terrainAt(s.terrain,x)-18];});
  s.phase='ready';s.title=actor===0?'Your move.':'TWILL found a new position.';
  const detail=`${actor===0?'You':'TWILL'} moved ${direction} ${Math.abs(player.x-start)} px.`;s.detail=detail;
  return {state:s,detail,applied:true,animation:{kind:'move',actor,path,duration:600}};
}
module.exports={newTerrain,terrainAt,traceShot,resolveShot,resolveMove};
