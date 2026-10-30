/* Hosted display bridge: Twilio Sync -> PhoneArcade.receive(). Plays each turn's timeline with the same
   timing the local preview uses, warms the model step by step, and asks for TWILL's turn when the board says so. */
(function (root) {
  'use strict';
  // Re-time one timeline item for this browser. `base` is the browser time of the turn's first item; motion
  // start times move by the same offset, so animations and damage line up as they did on the server clock.
  function retime(item, base) {
    const event = structuredClone(item);
    if (event.state?.motion && Number.isFinite(event.t0)) event.state.motion.startedAt = base + (event.state.motion.startedAt - event.t0);
    return { when: base + event.at, state: event.state, activity: event.activity };
  }
  if (typeof module !== 'undefined' && module.exports) { module.exports = { retime }; return; }

  const api = root.PhoneArcade, cfg = root.PHONE_ARCADE_CONFIG || {};
  if (!api || !cfg.syncTokenUrl || !root.Twilio?.Sync) return;
  const status = text => api.setConnection(true, text);
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const getJson = async url => { const r = await fetch(url, { method: 'POST', cache: 'no-store' }); const j = await r.json(); if (!r.ok || j.error) throw new Error(j.error || r.status); return j; };
  const bases = new Map();
  let twillRunning = false, ready = false;

  function apply(e) {
    if (e.state) {
      api.receive({ type: 'snapshot', state: e.state });
      if (e.state.phase === 'opponent-thinking') runTwill();
    }
    if (e.activity) api.receive({ type: 'activity', ...e.activity });
  }
  function play(item) {
    if (!bases.has(item.turn)) bases.set(item.turn, Date.now() + 150 - item.at);
    const e = retime(item, bases.get(item.turn));
    setTimeout(() => apply(e), Math.max(0, e.when - Date.now()));
  }
  async function runTwill() {
    if (twillRunning) return;
    twillRunning = true;
    try {
      for (let i = 0; i < 12; i++) {
        const r = await getJson('/twill');
        if (r.done || r.idle) return;
        await sleep(r.busy || r.warming ? 1500 : 50);
      }
    } catch (error) { status('TWILL could not move: ' + error.message); }
    finally { twillRunning = false; }
  }
  async function warm() {
    for (let failures = 0; failures < 5;) {
      try {
        const s = await getJson('/warm?phase=status');
        if (s.ready) { ready = true; status(`Connected · call ${cfg.phoneNumber || 'the game number'} and say your move`); return; }
        ready = false;
        status(`Warming up TWILL · step ${s.done + 1} of ${s.steps}`);
        await getJson('/warm?phase=step');
      } catch (error) { failures++; status('Warm-up retrying: ' + error.message); await sleep(2000); }
    }
  }
  async function token() { return (await getJson(cfg.syncTokenUrl)).token; }
  (async () => {
    status('Connecting to Twilio Sync…');
    const client = new root.Twilio.Sync.Client(await token());
    client.on('tokenAboutToExpire', async () => client.updateToken(await token()));
    const doc = await client.document(cfg.room);
    const data = doc.data || {};
    if (data.state) api.receive({ type: 'bootstrap', events: [{ type: 'snapshot', state: data.state }, ...(data.activity || []).map(a => ({ type: 'activity', ...a }))] });
    const list = await client.list(cfg.events);
    list.on('itemAdded', e => play(e.item.data));
    await warm();
    if (data.state?.phase === 'opponent-thinking') runTwill();
    // Keep this container warm while the display is open, and re-warm if Twilio moved us to a new one.
    setInterval(() => { if (!twillRunning) warm(); }, 180000);
  })().catch(error => status('Sync connection failed: ' + error.message));
})(typeof window === 'undefined' ? globalThis : window);
