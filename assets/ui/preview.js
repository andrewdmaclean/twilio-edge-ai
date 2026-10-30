(() => {
  const $=id=>document.getElementById(id), api=window.PhoneArcade;
  const section=$('preview-console');
  let enabled=false, busy=false;
  const requested=new URL(location.href).searchParams.get('room') || 'local-preview';
  const session=/^[a-zA-Z0-9-]{1,64}$/.test(requested)?requested:'local-preview';
  let stream=null, streamReady=false;
  function connectMock() {
    stream=new EventSource(`/api/preview/events?room=${encodeURIComponent(session)}`);
    api.setConnection(false,`Mock Sync · connecting to ${session}`,{previewTransport:true});
    stream.onopen=()=>{streamReady=true;api.setConnection(true,`Mock Sync · room ${session}`,{previewTransport:true});};
    stream.onmessage=e=>{
      if(!api.isPreview(game())){stream.close();return;}
      try {api.receive(JSON.parse(e.data));} catch {}
    };
    stream.onerror=()=>{streamReady=false;api.setConnection(false,`Mock Sync · reconnecting to ${session}`,{previewTransport:true});};
    window.addEventListener('pagehide',()=>stream.close());
  }
  const game=()=>document.querySelector('[data-game].active').dataset.game;
  function refresh() {
    section.hidden=!enabled||!api.isPreview(game());
    if(section.hidden && stream){stream.close();stream=null;streamReady=false;}
    const locked=!api.canCommand(game());
    $('preview-send').disabled=busy||locked;
    $('preview-input').disabled=busy||locked;
    $('preview-input').placeholder=game()==='tanks'?'Fire at angle 45, power 70':'Put the fan below the ball';
  }
  window.addEventListener('phonearcade:render',refresh);
  fetch('/api/preview').then(r=>r.ok?r.json():null).then(info=>{
    if(!info?.enabled)return;
    enabled=true;$('preview-model').textContent=info.model;
    if(api.isPreview(game())&&info.transport==='mock-sync')connectMock();
    refresh();
    $('preview-status').textContent=`Real model → tool validation → Mock Sync → all displays. Room: ${session}. Open this URL in another tab to watch live updates.`;
  }).catch(()=>{}); // Public/hosted displays have no preview endpoint.
  $('preview-form').addEventListener('submit',async e=>{
    e.preventDefault();refresh();if(busy||section.hidden||!api.canCommand(game()))return;
    if(!streamReady){$('preview-status').textContent='Waiting for Mock Sync to connect. Please try again shortly.';return;}
    const text=$('preview-input').value.trim();if(!text)return;
    const target=game();busy=true;$('preview-send').disabled=true;$('preview-input').disabled=true;
    $('preview-status').textContent='Asking the model… First load can take a little longer.';
    $('preview-trace').hidden=true;$('preview-flag').hidden=true;
    try {
      const r=await fetch('/api/preview/command',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({game:target,text,session}),signal:AbortSignal.timeout(240000)});
      const out=await r.json();if(!r.ok)throw new Error(out.error||'Preview request failed.');
      $('preview-trace').hidden=false;$('preview-flag').hidden=false;$('preview-flag-send').disabled=false;$('preview-flag-note').value='';$('preview-flag-status').textContent='';
      $('preview-raw').textContent=(out.raw||'(empty output)')+(out.opponent?.raw?'\n\nTWILL — REAL MODEL OUTPUT\n'+out.opponent.raw:'')+(out.designer?.tries?'\n\nPUZZLE DESIGNER — REAL MODEL OUTPUT\n'+out.designer.tries.map((t,i)=>`Try ${i+1}: ${t.valid&&t.fits?'accepted':'rejected — '+(t.reason||'does not match the request')}\n${t.raw}`).join('\n\n'):'');
      $('preview-call').textContent=(out.call?JSON.stringify(out.call,null,2):'No tool call returned.')+(out.opponent?.call?'\n\nTWILL ACTION\n'+JSON.stringify(out.opponent.call,null,2):'');
      $('preview-result').textContent=JSON.stringify(out.validation,null,2)+'\n\n'+out.detail+(out.opponent?.error?'\n\nOpponent error: '+out.opponent.error:'');
      $('preview-status').textContent=`${out.applied?'Applied to preview': 'Board unchanged'} · ${(out.ms/1000).toFixed(1)}s · ${out.detail}`;
      // Board updates arrive exclusively through the mock Sync event stream.

    } catch(error) {$('preview-status').textContent=error.name==='TimeoutError'?'Model request timed out. Please try again.':error.message;}
    finally {busy=false;refresh();if(game()===target&&!section.hidden)$('preview-input').focus();}
  });
  // Saves the last command, board and model output for a person to review. Never added to training automatically.
  $('preview-flag').addEventListener('submit',async e=>{
    e.preventDefault();$('preview-flag-send').disabled=true;
    try {
      const r=await fetch('/api/preview/flag',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({session,note:$('preview-flag-note').value.trim()})});
      const out=await r.json();if(!r.ok)throw new Error(out.error||'Could not save the flag.');
      $('preview-flag-status').textContent=`Saved for review in ${out.file}. Not used for training unless someone adds it.`;
    } catch(error) {$('preview-flag-status').textContent=error.message;$('preview-flag-send').disabled=false;}
  });
})();
