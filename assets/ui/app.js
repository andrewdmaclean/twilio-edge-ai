(() => {
  'use strict';
  const { previews, validateSnapshot, validateActivity } = window.PhoneArcadeState;
  const $ = id => document.getElementById(id);
  const esc = v => String(v).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const states = structuredClone(previews), logs = { tanks: [], machine: [] }, heard = { tanks: null, machine: null };
  const config = window.PHONE_ARCADE_CONFIG || {};
  // A page for one game (config.game, the hosted /tanks.html or /machine.html) has no tabs and is always live.
  const single = ['tanks', 'machine'].includes(config.game) ? config.game : null;
  let current = single || (location.hash === '#machine' ? 'machine' : 'tanks');
  let source = null;
  let transportConnected = false;
  let mockTransport = false;
  let instructions = false;
  const examples = { tanks: ['“Fire at angle 45, power 70”', '“Move left 20 pixels”', '“Start a new match”'], machine: ['“Put the ramp below the ball”', '“Move the fan left”', '“Remove the fan”', '“Run the machine”'] };
  const svgStart = '<svg viewBox="0 0 900 400" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">';
  function tank(p, enemy, index) {
    const color = enemy ? '#ec7955' : '#4c7964', d = enemy ? -1 : 1;
    return `<g id="tank-${index}" transform="translate(${p.x} ${p.y})"><ellipse cx="0" cy="9" rx="45" ry="9" fill="#344e3820"/><g transform="scale(${d} 1)"><path d="M-30-9h58l10 15H-38z" fill="${color}"/><rect x="-35" y="1" width="70" height="17" rx="8" fill="#354b3c"/>${[-24,-8,8,24].map(x=>`<circle cx="${x}" cy="9" r="5" fill="#92a67f"/><circle cx="${x}" cy="9" r="2" fill="#3c5240"/>`).join('')}<path d="M-19-10v-14q0-5 5-5h22q5 0 7 5l4 14" fill="${color}"/><rect x="-7" y="-35" width="47" height="7" rx="2" fill="${color}" transform="rotate(${-p.angle} 0 -31)"/><path d="M-10-20h10" stroke="#f7f1d4" stroke-width="3"/></g></g>`;
  }
  function tanksScene(s) {
    const shot=s.motion?.kind==='shot'?s.motion:null;
    const trace=shot?`<polyline id="shot-trail" points="" fill="none" stroke="${shot.actor?'#f07850':'#4a7864'}" stroke-width="2" stroke-dasharray="3 6" opacity=".65"/><g id="shot-shell" opacity="0"><circle r="7" fill="#f7d993" opacity=".5"/><circle r="3.5" fill="#f2a050"/></g><g id="shot-impact" opacity="0"><path d="m0-25 6 15 18-6-10 14 12 13-17-3-8 18-5-18-18 2 10-13-13-12 17 2z" fill="#ed8a4e"/><circle r="10" fill="#f6d58c"/></g>`:'';
    const land=s.terrain?`M0 ${s.terrain[0]} ${s.terrain.slice(1).map((y,i)=>`L${(i+1)*5} ${y}`).join(' ')} L900 400H0Z`:null;
    const low=shot?Math.min(0,...shot.path.map(p=>p[1]-24)):0;
    const start=svgStart.replace('0 0 900 400',`0 ${low} 900 ${400-low}`);
    return start + `<defs><pattern id="soil" width="21" height="21" patternUnits="userSpaceOnUse"><circle cx="3" cy="6" r="1" fill="#6e825b" opacity=".25"/><path d="M12 15h3" stroke="#6e825b" opacity=".22"/></pattern></defs>
    <circle cx="689" cy="65" r="37" fill="#e3e6b8"/><circle cx="689" cy="65" r="46" fill="none" stroke="#d9dfbd" stroke-dasharray="2 8"/>
    <g fill="#f5f5e9" opacity=".9"><path d="M70 93c-5-17 14-23 23-14 3-25 43-29 49-3 25-11 39 7 31 17z"/><path d="M468 56c-5-12 9-19 18-12 6-21 33-19 37 0 20-7 29 7 23 12z"/></g>
    <path d="M0 245Q100 116 236 190T465 194T700 145T900 195V400H0Z" fill="#c8d4b8"/><path d="M0 287Q140 174 266 239T490 232T743 211T900 250V400H0Z" fill="#b0c29b"/>
    ${land?`<path d="${land}" fill="#7f966b"/><path d="${land}" fill="url(#soil)"/><polyline points="${s.terrain.map((y,i)=>`${i*5},${y}`).join(' ')}" stroke="#a8bd8a" stroke-width="6" fill="none"/>`:`<path d="M0 294Q75 280 125 272Q170 267 220 279Q300 302 359 331Q420 358 474 344Q558 319 622 279Q681 246 725 259Q811 277 900 296V400H0Z" fill="#8ba478"/>`}
    <g stroke="#718e60" stroke-width="2"><path d="M72 280l-4-12m4 12 5-9M310 318l-3-12m3 12 5-8M573 305l-4-10m4 10 4-13M822 285l-2-12m2 12 5-7"/></g>
    ${trace}${s.players.map((p,i)=>tank(p, i===1, i)).join('')}<g font-family="monospace" font-size="9" letter-spacing="2" fill="#4f6c4a"><text x="${s.players[0].x}" y="${s.players[0].y-85}" text-anchor="middle">${esc(s.players[0].name)}</text><text x="${s.players[1].x}" y="${s.players[1].y-85}" text-anchor="middle">${esc(s.players[1].name)}</text></g><g transform="translate(435 110)" stroke="#79906d" fill="none"><circle r="14" opacity=".3"/><path d="M-22 0h10m24 0h10M0-22v10M0 12v10" opacity=".5"/></g><text x="28" y="377" fill="#dae3c9" font-family="monospace" font-size="8" letter-spacing="2">A SMALL BATTLE. A BIG IDEA.</text></svg>`;
  }
  function part(p, index) {
    const x = 55 + p.x * 39, y = 18 + p.y * 27;
    const shapes = {
      ball: '<circle r="14" fill="#ee8057" stroke="#c86444" stroke-width="2"/><path d="M-7-6q4-5 10-3" fill="none" stroke="#f7bb8c" stroke-width="3" stroke-linecap="round"/>',
      ramp: '<path d="M-60-20 60 20v13H-60z" fill="#bb9664" stroke="#917651" stroke-width="2"/><path d="m-60-20 120 40" stroke="#e4c99c" stroke-width="5"/><path d="m-40 25 8-21m30 24 7-14m30 17 5-10" stroke="#94794f" stroke-width="2"/>',
      bucket: '<path d="M-27-20-20 26q20 12 40 0l7-46" fill="#779a8c" stroke="#4e7567" stroke-width="3"/><ellipse cy="-20" rx="27" ry="8" fill="#3c6156" stroke="#91b0a1" stroke-width="3"/><path d="M-27-15c-30-44 84-44 54 0" stroke="#688a7a" fill="none" stroke-width="3"/><path d="M-12-5v23m13-21v25m12-25-2 22" stroke="#9bb5a4" stroke-width="2"/>',
      trampoline: '<path d="m-36 7-8 20m80-20 8 20" stroke="#64816c" stroke-width="4"/><ellipse rx="47" ry="10" fill="#6e927c" stroke="#405e4d" stroke-width="3"/><ellipse rx="36" ry="5" fill="#b3ca9c"/>',
      fan: '<path d="M0 20v22m-18 0h36" stroke="#537965" stroke-width="5"/><circle r="26" fill="#d5dfc8" stroke="#537965" stroke-width="3"/><g class="fan-rotor"><path d="M0 0C-30-27 15-36 7-6 39-24 40 18 8 6 14 40-26 28-6 6-37 10-32-24 0 0" fill="#7e9e87"/></g><circle r="5" fill="#486b59"/>',
      balloon: '<ellipse cy="-10" rx="21" ry="28" fill="#e78b6a"/><path d="m-4 17 8 0-4-6z" fill="#c97555"/><path d="M0 18c-20 20 20 30 0 50" fill="none" stroke="#8d947c"/><path d="M-11-22q3-8 9-8" stroke="#f6c8a1" stroke-width="3" stroke-linecap="round"/>',
      candle: '<rect x="-9" y="-8" width="18" height="39" rx="3" fill="#e3c881"/><path class="candle-flame" d="M0-11C-18-26 4-31 0-43 23-21 5-11 0-11" fill="#ed9460"/><path d="M0-10v5" stroke="#635f49"/>',
      scissors: '<g stroke="#6d8a78" stroke-width="4" fill="none"><circle cx="-12" cy="18" r="9"/><circle cx="12" cy="18" r="9"/><path d="m-7 12 27-40m-13 40-27-40"/></g><circle r="3" fill="#dabb80"/>',
    };
    return `<g id="part-${index}" transform="translate(${x} ${y})">${shapes[p.part]}<text y="65" text-anchor="middle" fill="#74816a" font-family="monospace" font-size="8" letter-spacing="1.4">${p.part.toUpperCase()}</text></g>`;
  }
  function machineScene(s) {
    return svgStart + `<defs><pattern id="grid" width="39" height="27" patternUnits="userSpaceOnUse" x="55" y="18"><circle cx="0" cy="0" r="1.2" fill="#aebba1"/></pattern></defs><rect x="20" y="0" width="860" height="370" rx="8" fill="url(#grid)"/><path d="M22 367h856" stroke="#b3c0a5" stroke-width="2"/><path d="M22 373h856" stroke="#cbd4be" stroke-width="2"/>${s.parts.map(part).join('')}<text id="simulation-meter" x="865" y="20" text-anchor="end" fill="#74816a" font-family="monospace" font-size="10"></text><text x="28" y="395" fill="#89977b" font-family="monospace" font-size="8" letter-spacing="2">ONE THING LEADS TO ANOTHER.</text></svg>`;
  }
  function render() {
    const s = states[current], preview = s.status === 'preview';
    document.querySelectorAll('[data-game]').forEach(b => { const active = b.dataset.game === current; b.classList.toggle('active', active); b.setAttribute('aria-pressed', String(active)); });
    $('game-title').textContent = current === 'tanks' ? 'Tiny Tanks' : 'The Incredible Machine';
    $('board-status').textContent = preview ? (s.phase==='machine-running'?'RUNNING':s.phase==='designing'?'DESIGNING':s.phase==='opponent-thinking'?'TWILL THINKING':s.phase==='finished'?'MATCH OVER':single?'LIVE':'PREVIEW') : s.status.toUpperCase();
    $('board-meta').textContent = current === 'tanks' ? `HILLSIDE / ${String(s.round).padStart(2,'0')}` : `WORKSHOP / ${String(s.level).padStart(2,'0')}`;
    $('turn-title').textContent = s.title; $('turn-detail').textContent = s.detail;
    $('scene').setAttribute('aria-label', current === 'tanks' ? `${preview&&!single?'Preview. ':''}${s.players.map(p=>`${p.name}: ${p.health} health`).join('. ')}. ${s.detail}` : `${preview&&!single?'Preview. ':''}${s.goal} Board parts: ${s.parts.map(p=>p.part).join(', ')}. ${s.detail}`);
    $('scoreboard').innerHTML = current === 'tanks' ? `${playerScore(s.players[0],false)}<div class="wind">WIND<strong>${s.wind < 0 ? '←' : '→'} ${Math.abs(s.wind)}</strong></div>${playerScore(s.players[1],true)}` : `<div class="machine-score">THE OBJECTIVE<strong>${esc(s.goal)}</strong></div><div class="parts">PARTS AVAILABLE<br>${esc(s.bin.join(' · ').toUpperCase()) || 'ALL PARTS PLACED'}</div>`;
    $('scene').innerHTML = current === 'tanks' ? tanksScene(s) : machineScene(s);
    $('scene').classList.toggle('simulation-running',s.phase==='machine-running');
    window.PhoneArcadePlayback?.attach($('scene'),s.motion);
    $('ai-panel').hidden = !heard[current]; if (heard[current]) { $('ai-heard').textContent = `“${heard[current].said}”`; $('ai-understood').textContent = heard[current].understood; }
    $('opponent-line').hidden=current!=='tanks';
    $('opponent-reply').textContent=s.opponent?.reply || (s.phase==='opponent-thinking'?'Choosing an action and a few words for you…':'Take your turn. TWILL will choose its next move.');
    $('opponent-source').textContent=s.opponent?.source==='model'?'MODEL':s.opponent?.source==='bot'?'BOT':s.opponent?.source==='unavailable'?'UNAVAILABLE':s.phase==='opponent-thinking'?'THINKING':'READY';
    $('opponent-line').classList.toggle('thinking',s.phase==='opponent-thinking');
    $('parts-inventory').hidden=current!=='machine';
    if(current==='machine') {
      const fixedCount=s.fixedCount??previews.machine.parts.length;
      const row=p=>`<li><strong>${esc(p.part)}</strong><span>cell ${p.x}, ${p.y}</span></li>`;
      $('fixed-parts').innerHTML=s.parts.slice(0,fixedCount).map(row).join('');
      $('placed-parts').innerHTML=s.parts.slice(fixedCount).map(row).join('')||'<li class="parts-empty">No parts placed yet.</li>';
      const counts={};for(const part of s.bin)counts[part]=(counts[part]||0)+1;
      $('bin-parts').innerHTML=Object.entries(counts).map(([part,count])=>`<li><strong>${esc(part)}</strong><span>× ${count}</span></li>`).join('')||'<li class="parts-empty">All parts are on the board.</li>';
    }
    $('command-examples').innerHTML = examples[current].map(t=>`<div class="command-example"><span aria-hidden="true">↳</span><span>${esc(t)}</span></div>`).join('');
    window.dispatchEvent?.(new Event('phonearcade:render'));
    const items = logs[current];
    $('activity-list').innerHTML = items.length ? items.map((a,i)=>`<li><span class="log-number">${String(items.length-i).padStart(2,'0')}</span><span>${esc(a.text)}</span><span class="log-tag">${esc(a.label)}</span></li>`).join('') : '<li class="empty-activity"><span class="log-number">—</span><span>Your next great move starts with a message.</span><span class="log-tag">WAITING FOR PHONE</span></li>';
  }
  function playerScore(p, enemy) {
    return `<div class="player ${enemy?'enemy':''}"><div class="player-label"><span>${esc(p.name)}</span><span>${p.health} <span aria-label="health">HP</span></span></div><div class="health-track"><span style="width:${p.health}%"></span></div></div>`;
  }
  function setConnection(isConnected, detail, { previewTransport = false } = {}) {
    const connected = Boolean(isConnected);
    transportConnected = connected;
    mockTransport = previewTransport;
    window.dispatchEvent?.(new Event('phonearcade:render'));
    $('connection-dot').classList.toggle('connected',connected);
    $('connection-label').textContent = detail || (connected ? 'Connected · waiting for your phone' : 'Display mode · not connected');
  }
  function configure(next) {
    const phone = typeof next.phoneNumber === 'string' && /^\+[1-9]\d{6,14}$/.test(next.phoneNumber) ? next.phoneNumber : null;
    const room = typeof next.roomCode === 'string' && /^[A-Za-z0-9-]{1,20}$/.test(next.roomCode) ? next.roomCode : null;
    $('phone-number').hidden = !phone; $('phone-unavailable').hidden = Boolean(phone);
    const callOnly = next?.contact === 'call', verb = callOnly ? 'Call' : 'Text or call';
    if(phone) { $('phone-number').textContent = typeof next.phoneDisplay === 'string' && next.phoneDisplay.length <= 30 ? next.phoneDisplay : phone; $('phone-number').href = `${callOnly ? 'tel' : 'sms'}:${phone}`; }
    $('session-line').hidden = !room; $('session-code').textContent = room || '';
    instructions = Boolean(phone);
    $('join-instruction').textContent = phone ? (room ? `${verb} this number. Use room ${room} when prompted by the phone service.` : callOnly ? (single ? `Call this number and press ${single === 'tanks' ? '1 for Tiny Tanks' : '2 for The Incredible Machine'}, then say your move.` : 'Call this number, press 1 for Tiny Tanks or 2 for The Incredible Machine, then say your move.') : 'Text or call this number. Follow the phone service instructions to join your game.') : 'This display is ready. A game phone number has not been configured yet.';
  }
  function receive(event) {
    if (!event || typeof event !== 'object') return false;
    if (event.type === 'bootstrap' && Array.isArray(event.events) && event.events.length <= 18 && event.events.every(item => item && ((item.type === 'snapshot' && validateSnapshot(item.state)) || (item.type === 'activity' && validateActivity(item))))) {
      logs.tanks=[];logs.machine=[];
      for(const item of event.events) receive(item);
      render();return true;
    }
    if (event.type === 'snapshot' && validateSnapshot(event.state)) {
      states[event.state.game] = structuredClone(event.state);
      if (event.state.game === current) render();
      return true;
    }
    if (event.type === 'activity' && validateActivity(event)) {
      logs[event.game].unshift({text:event.text,label:event.label}); logs[event.game] = logs[event.game].slice(0,8);
      // The latest thing the player said, and what the model made of it.
      if (event.label === 'INPUT') heard[event.game] = { said: event.text, understood: 'Understanding…' };
      if (event.label === 'AI UNDERSTOOD' && heard[event.game]) heard[event.game].understood = event.text;
      if (event.game === current) render();
      return true;
    }
    return false;
  }
  function connect(url) {
    source?.close(); source = null;
    // Room authorization belongs to the service. Restrict the built-in transport to this origin.
    let target;
    try { target = new URL(url, location.href); } catch { setConnection(false,'Invalid event endpoint'); return false; }
    if (target.origin !== location.origin || !['http:','https:'].includes(target.protocol)) { setConnection(false,'Event endpoint must use this origin'); return false; }
    source = new EventSource(target.href);
    setConnection(false,'Connecting to your game…');
    source.onopen = () => setConnection(true, instructions ? 'Connected · ready for your phone' : 'Display connected · phone not configured');
    source.onmessage = e => { try { receive(JSON.parse(e.data)); } catch { /* Ignore malformed transport messages. */ } };
    source.onerror = () => setConnection(false,'Connection interrupted · reconnecting…');
    return true;
  }
  if (single) document.querySelector('.game-tabs')?.setAttribute('hidden', '');
  else {
    document.querySelectorAll('[data-game]').forEach(b=>b.addEventListener('click',()=>{ current=b.dataset.game; history.replaceState(null,'',`#${current}`);render(); }));
    window.addEventListener('hashchange',()=>{current=location.hash==='#machine'?'machine':'tanks';render();});
  }
  const dialog = $('how-dialog');
  $('how-button').addEventListener('click',()=>dialog.showModal());
  dialog.querySelector('button').addEventListener('click',()=>dialog.close());
  dialog.addEventListener('click',e=>{if(e.target===dialog){const r=dialog.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)dialog.close();}});
  // A Twilio Sync bridge can feed authoritative snapshots and move receipts through receive().
  window.PhoneArcade = Object.freeze({ receive, configure, connect, setConnection, canCommand(game = current){return !['parsing','player-shot','player-move','opponent-thinking','opponent-shot','opponent-move','machine-running','designing'].includes(states[game]?.phase);}, isPreview(game = current){return states[game]?.status === 'preview' && !source && !instructions && (!transportConnected || mockTransport);}, disconnect(){source?.close();source=null;setConnection(false);} });
  configure(config); render();
  if (typeof config.eventsUrl === 'string' && config.eventsUrl) connect(config.eventsUrl);
})();
