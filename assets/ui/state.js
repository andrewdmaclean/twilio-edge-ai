/* Display-only state contract; no game rules or phone command execution live here. */
(function (root) {
  'use strict';
  const PARTS = ['ball', 'ramp', 'bucket', 'balloon', 'fan', 'candle', 'trampoline', 'scissors'];
  const finite = (v, min, max) => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
  const short = (v, max = 200) => typeof v === 'string' && v.length <= max;
  function validateMotion(m) {
    if(!m||!short(m.id,100)||!finite(m.startedAt,0,1e15)||!finite(m.duration,0,12000))return false;
    if(m.kind==='shot'||m.kind==='move')return [0,1].includes(m.actor)&&Array.isArray(m.path)&&m.path.length>=2&&m.path.length<=2000&&m.path.every(p=>Array.isArray(p)&&p.length===2&&p.every(v=>finite(v,-10000,10000)))&&(m.kind!=='shot'||(Array.isArray(m.impact)&&m.impact.length===2&&m.impact.every(v=>finite(v,-10000,10000))&&finite(m.damage,0,100)));
    if(m.kind!=='machine'||!Array.isArray(m.frames)||!m.frames.length||m.frames.length>300)return false;
    let previous=-1;
    return m.frames.every(f=>{
      if(!f||!finite(f.t,0,m.duration+1)||f.t<previous||!Array.isArray(f.bodies)||f.bodies.length>60)return false;
      previous=f.t;
      return f.bodies.every(b=>b&&Number.isInteger(b.index)&&finite(b.index,0,59)&&finite(b.x,-2000,3000)&&finite(b.y,-2000,3000)&&typeof b.visible==='boolean'&&typeof b.lit==='boolean');
    });
  }
  function validateSnapshot(s) {
    if (!s || !['tanks', 'machine'].includes(s.game) || !short(s.status, 30) || !short(s.title) || !short(s.detail)) return false;
    if(s.phase!==undefined&&!['ready','parsing','player-shot','player-move','opponent-thinking','opponent-shot','opponent-move','machine-running','designing','finished'].includes(s.phase))return false;
    if(s.recentDesigns!==undefined&&(!Array.isArray(s.recentDesigns)||s.recentDesigns.length>10||!s.recentDesigns.every(d=>short(d,400))))return false;
    if(s.designer!==undefined&&(!s.designer||!['model','generator'].includes(s.designer.source)))return false;
    if(s.motion!==undefined&&!validateMotion(s.motion))return false;
    if(s.opponent!==undefined&&(!s.opponent||!short(s.opponent.reply)||!['model','bot','unavailable'].includes(s.opponent.source)))return false;
    if(s.simulation!==undefined&&(!s.simulation||typeof s.simulation.won!=='boolean'||!short(s.simulation.reason)||!finite(s.simulation.elapsed,0,12000)))return false;
    if (s.game === 'tanks') {
      if(s.terrain!==undefined&&(!Array.isArray(s.terrain)||s.terrain.length!==181||!s.terrain.every(v=>finite(v,180,390))))return false;
      return Array.isArray(s.players) && s.players.length === 2 && s.players.every(p =>
        p && short(p.name, 24) && finite(p.health, 0, 100) && finite(p.x, 30, 870) && finite(p.y, 70, 380) && finite(p.angle, 0, 90)) &&
        finite(s.wind, -100, 100) && Number.isSafeInteger(s.round) && s.round > 0 &&
        (s.trajectory === undefined || (Array.isArray(s.trajectory) && s.trajectory.length <= 2000 && s.trajectory.every(p => Array.isArray(p) && p.length === 2 && p.every(v => finite(v, -10000, 10000)))));
    }
    return short(s.goal) && Array.isArray(s.parts) && s.parts.length <= 60 &&
      (s.fixedCount===undefined||(Number.isInteger(s.fixedCount)&&s.fixedCount>=0&&s.fixedCount<=s.parts.length)) && s.parts.every(p =>
      p && PARTS.includes(p.part) && finite(p.x, 0, 20) && finite(p.y, 0, 12)) &&
      Array.isArray(s.bin) && s.bin.length <= 30 && s.bin.every(p => PARTS.includes(p)) && Number.isSafeInteger(s.level) && s.level > 0;
  }
  function validateActivity(a) {
    return a && ['tanks', 'machine'].includes(a.game) && short(a.text) && short(a.label, 35);
  }
  const previews = {
    tanks: { game: 'tanks', status: 'preview', title: 'The battlefield is ready.', detail: 'Choose an angle and power for your first shot.', round: 1, wind: 3, phase: 'ready',
      players: [{ name: 'YOU', health: 100, x: 170, y: 262, angle: 45 }, { name: 'TWILL', health: 100, x: 725, y: 243, angle: 45 }] },
    machine: { game: 'machine', status: 'preview', title: 'Every great idea starts a chain reaction.', detail: 'Place parts, then say “run the machine”.', phase: 'ready', level: 1, fixedCount: 3, goal: 'Get the ball into the bucket.',
      parts: [{ part: 'ball', x: 3, y: 2 }, { part: 'ramp', x: 5, y: 6 }, { part: 'bucket', x: 9, y: 10 }], bin: ['ramp', 'trampoline', 'fan'] },
  };
  const api = { validateSnapshot, validateActivity, validateMotion, previews, PARTS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PhoneArcadeState = api;
})(typeof window === 'undefined' ? globalThis : window);
