(function(root){
  'use strict';
  const lerp=(a,b,f)=>a+(b-a)*f;
  function sample(m,now) {
    const elapsed=Math.max(0,now-m.startedAt),progress=m.duration?Math.min(1,elapsed/m.duration):1;
    if(m.kind==='machine') {
      const frames=m.frames;let i=0;while(i<frames.length-2&&frames[i+1].t<elapsed)i++;
      const a=frames[i],b=frames[Math.min(i+1,frames.length-1)],f=Math.max(0,Math.min(1,(elapsed-a.t)/(b.t-a.t||1)));
      return {progress,elapsed,bodies:a.bodies.map(body=>{
        const next=b.bodies.find(n=>n.index===body.index)||body;
        return {...body,x:lerp(body.x,next.x,f),y:lerp(body.y,next.y,f),visible:f>=1?next.visible:body.visible,lit:f>=1?next.lit:body.lit};
      })};
    }
    const q=progress*(m.path.length-1),i=Math.min(m.path.length-2,Math.floor(q)),f=q-i;
    return {progress,elapsed,x:lerp(m.path[i][0],m.path[i+1][0],f),y:lerp(m.path[i][1],m.path[i+1][1],f),path:m.path.slice(0,Math.ceil(q)+1)};
  }
  let handle=null;
  function attach(scene,m) {
    if(handle!==null)root.cancelAnimationFrame?.(handle);handle=null;
    if(!m)return;
    const reduced=root.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const frame=()=>{
      const time=reduced?m.startedAt+m.duration+1000:Date.now(),p=sample(m,time);
      if(m.kind==='machine') {
        for(const b of p.bodies) {
          const node=scene.querySelector(`#part-${b.index}`);if(!node)continue;
          node.setAttribute('transform',`translate(${b.x} ${b.y})`);node.setAttribute('opacity',b.visible?'1':'0');
          const flame=node.querySelector('.candle-flame');if(flame)flame.setAttribute('opacity',b.lit?'1':'0');
        }
        scene.classList.toggle('simulation-running',p.progress<1);
        const meter=scene.querySelector('#simulation-meter');if(meter)meter.textContent=`${(Math.min(p.elapsed,m.duration)/1000).toFixed(1)} / ${(m.duration/1000).toFixed(1)}s`;
      } else if(m.kind==='move') {
        scene.querySelector(`#tank-${m.actor}`)?.setAttribute('transform',`translate(${p.x} ${p.y})`);
      } else {
        const shell=scene.querySelector('#shot-shell'),impact=scene.querySelector('#shot-impact');
        shell?.setAttribute('transform',`translate(${p.x} ${p.y})`);shell?.setAttribute('opacity',p.progress<1?'1':'0');
        const trail=scene.querySelector('#shot-trail');trail?.setAttribute('points',p.path.map(pt=>pt.join(',')).join(' '));
        const age=p.elapsed-m.duration,burst=Math.max(0,Math.min(1,age/600));
        impact?.setAttribute('transform',`translate(${m.impact[0]} ${m.impact[1]}) scale(${0.3+burst*1.8})`);
        impact?.setAttribute('opacity',age>=0&&age<600?String(1-burst):'0');
      }
      if(!reduced&&p.elapsed<m.duration+(m.kind==='shot'?650:0)&&root.requestAnimationFrame)handle=root.requestAnimationFrame(frame);
    };
    frame();
  }
  const api={sample,attach};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.PhoneArcadePlayback=api;
})(typeof window==='undefined'?globalThis:window);
