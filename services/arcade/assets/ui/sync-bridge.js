/* Hosted display bridge: Twilio Sync -> PhoneArcade.receive(). Plays each turn's timeline with the same
   timing the local preview uses, warms the model step by step, and tells the server which game this screen
   shows (calls control that game). */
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
  let ready = false;

  function apply(e) {
    if (e.state) {
      show(e.state.game); // a move always shows its own game
      api.receive({ type: 'snapshot', state: e.state });
    }
    if (e.activity) api.receive({ type: 'activity', ...e.activity });
  }
  function play(item) {
    if (!bases.has(item.turn)) bases.set(item.turn, Date.now() + 150 - item.at);
    const e = retime(item, bases.get(item.turn));
    setTimeout(() => apply(e), Math.max(0, e.when - Date.now()));
  }
  const shown = () => (location.hash === '#machine' ? 'machine' : 'tanks');
  const show = game => { if (['tanks', 'machine'].includes(game) && game !== shown()) document.querySelector(`[data-game="${game}"]`)?.click(); };
  async function warm() {
    for (let failures = 0; failures < 5;) {
      try {
        const s = await getJson('/warm?phase=status');
        if (s.ready) { ready = true; status(`Connected · call ${cfg.phoneNumber || 'the game number'} and say your move`); return; }
        ready = false;
        status(`Warming up the models · step ${s.done + 1} of ${s.steps}`);
        await getJson('/warm?phase=step');
      } catch (error) { failures++; status('Warm-up retrying: ' + error.message); await sleep(2000); }
    }
  }
  async function token() { return (await getJson(cfg.syncTokenUrl)).token; }
  (async () => {
    status('Connecting to Twilio Sync…');
    const client = new root.Twilio.Sync.Client(await token());
    client.on('tokenAboutToExpire', async () => client.updateToken(await token()));
    // Open boards only if they exist: opening would otherwise create empty documents. A missing board is a fresh game.
    const boards = await Promise.all(Object.values(cfg.rooms).map(name => client.document({ id: name, mode: 'open_existing' }).then(d => d.data || {}, () => ({}))));
    const events = boards.flatMap(b => b.state ? [{ type: 'snapshot', state: b.state }, ...(b.activity || []).slice(-8).map(a => ({ type: 'activity', ...a }))] : []);
    if (events.length) api.receive({ type: 'bootstrap', events: events.slice(0, 18) });
    const list = await client.list(cfg.events);
    list.on('itemAdded', e => play(e.item.data));
    // The caller's keypad choice at /arcade: switch to that game as soon as they press 1 or 2.
    // Opened or created: on a fresh deploy the first keypress creates it, and this screen must already be listening.
    const arcade = await client.document(cfg.arcade).catch(() => null);
    if (arcade) { show(arcade.data?.current); arcade.on('updated', e => show(e.data?.current)); }
    await warm();
    // Keep this container warm while the display is open, and re-warm if Twilio moved us to a new one.
    setInterval(warm, 180000);
  })().catch(error => status('Sync connection failed: ' + error.message));
})(typeof window === 'undefined' ? globalThis : window);
