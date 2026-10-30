// Deterministic 60 Hz rigid-particle machine. Coordinates match the display SVG.
const X=x=>55+39*x,Y=y=>18+27*y;
const DT=1000/60,R=14;
function simulate(parts,{maxTicks=480}={}) {
  const items=parts.map((p,index)=>({...p,index,x:X(p.x),y:Y(p.y),vx:0,vy:0,visible:true,lit:true,caught:false}));
  const ball=items.find(p=>p.part==='ball');
  if(!ball)return {frames:[],won:false,reason:'There is no ball on the board.',elapsed:0};
  const frames=[];let won=false,reason='The ball did not reach the bucket.',rest=0;
  const record=t=>frames.push({t:Math.round(t*DT),bodies:items.map(p=>({index:p.index,x:+p.x.toFixed(3),y:+p.y.toFixed(3),visible:p.visible,lit:p.lit}))});
  record(0);
  let tick=0;
  for(tick=1;tick<=maxTicks;tick++) {
    for(const b of items.filter(p=>p.part==='ball'&&p.visible&&!p.caught)) {
      const px=b.x,py=b.y;
      b.vy+=0.23;
      for(const fan of items.filter(p=>p.part==='fan')) {
        const dx=b.x-fan.x,dy=b.y-fan.y;
        if(dx>-30&&dx<200&&Math.abs(dy)<65){b.vx+=0.17*(1-Math.max(0,dx)/230);b.vy-=0.06;}
      }
      b.vx=Math.max(-12,Math.min(12,b.vx));b.vy=Math.max(-14,Math.min(14,b.vy));
      b.x+=b.vx;b.y+=b.vy;
      // One-way ramp surfaces: a ball approaches the top, projects onto its slope, then rolls downhill.
      for(const ramp of items.filter(p=>p.part==='ramp')) {
        const top=x=>ramp.y+(x-ramp.x)/3;
        if(b.x>=ramp.x-60-R/2&&b.x<=ramp.x+60&&py+R<=top(px)+3&&b.y+R>=top(b.x)&&b.vy>=-0.5) {
          b.y=top(b.x)-R;
          const tangent=Math.max(0,b.vx*0.948683+b.vy*0.316228)+0.10;
          b.vx=tangent*0.948683;b.vy=tangent*0.316228;
        }
      }
      for(const t of items.filter(p=>p.part==='trampoline')) {
        if(Math.abs(b.x-t.x)<=45&&py+R<=t.y&&b.y+R>=t.y&&b.vy>0){b.y=t.y-R;b.vy=-Math.min(12,Math.max(7,b.vy*1.15));if(Math.abs(b.vx)<0.8)b.vx=2.5;}
      }
      for(const bucket of items.filter(p=>p.part==='bucket')) {
        const lip=bucket.y-20;
        if(Math.abs(b.x-bucket.x)<=27-R&&py+R<=lip&&b.y+R>=lip&&b.vy>0) {
          b.x=bucket.x;b.y=bucket.y+6;b.vx=0;b.vy=0;b.caught=true;
          if(b===ball){won=true;reason='The ball landed in the bucket. Puzzle solved!';}
        } else if(Math.abs(b.x-bucket.x)<27+R&&b.y>lip&&b.y<bucket.y+30) {
          b.x=b.x<bucket.x?bucket.x-27-R:bucket.x+27+R;b.vx*=-0.5;
        }
      }
      if(b.y+R>=366){b.y=366-R;b.vy=Math.abs(b.vy)>1?-b.vy*0.18:0;b.vx*=0.94;}
      if(b.x<15||b.x>885){b.x=Math.max(15,Math.min(885,b.x));b.vx*=-0.5;}
    }
    // Ball/ball collisions exchange normal momentum; no stochastic outcomes.
    const balls=items.filter(p=>p.part==='ball'&&!p.caught);
    for(let i=0;i<balls.length;i++)for(let j=i+1;j<balls.length;j++) {
      const a=balls[i],b=balls[j],dx=b.x-a.x,dy=b.y-a.y,d=Math.hypot(dx,dy);
      if(d>0&&d<2*R){const nx=dx/d,ny=dy/d,p=(2*R-d)/2;a.x-=nx*p;a.y-=ny*p;b.x+=nx*p;b.y+=ny*p;const v=(a.vx-b.vx)*nx+(a.vy-b.vy)*ny;if(v>0){a.vx-=v*nx;a.vy-=v*ny;b.vx+=v*nx;b.vy+=v*ny;}}
    }
    for(const balloon of items.filter(p=>p.part==='balloon'&&p.visible)) {
      balloon.vy=Math.max(-1.2,balloon.vy-0.035);balloon.y+=balloon.vy;
      for(const other of items) {
        const hot=other.part==='candle'&&other.lit;
        if((other.part==='scissors'||hot||other.part==='ball')&&Math.hypot(balloon.x-other.x,balloon.y-(hot?other.y-30:other.y))<32)balloon.visible=false;
      }
      if(balloon.y< -40)balloon.visible=false;
    }
    for(const candle of items.filter(p=>p.part==='candle'))if(balls.some(b=>Math.hypot(b.x-candle.x,b.y-(candle.y-25))<22))candle.lit=false;
    if(tick%3===0||won)record(tick);
    rest=(ball.y>=351&&Math.hypot(ball.vx,ball.vy)<0.2)?rest+1:0;
    if(won||rest>35)break;
  }
  const elapsed=Math.min(tick,maxTicks)*DT;
  if(frames.at(-1).t<Math.round(elapsed))record(Math.min(tick,maxTicks));
  return {frames,won,reason,elapsed:Math.round(elapsed)};
}
module.exports={simulate,X,Y};
