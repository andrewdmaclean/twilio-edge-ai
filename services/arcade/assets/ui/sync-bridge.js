/* Hosted big-screen bridge. On a game page (config.game) it reads only that game's board and events list and plays
   each turn's timeline with the local preview's timing. On every arcade page (including the landing page) it
   opens the game a caller just picked at /arcade (press 1 or 2), and warms the shared model step by step. */
(function (root) {
  'use strict';
  // Re-time one timeline item for this browser. `base` is the browser time of the turn's first item; motion
  // start times move by the same offset, so animations and damage line up as they did on the server clock.
  function retime(item, base) {
    const event = structuredClone(item);
    if (event.state?.motion && Number.isFinite(event.t0)) event.state.motion.startedAt = base + (event.state.motion.startedAt - event.t0);
    return { when: base + event.at, state: event.state, activity: event.activity };
  }
  // Where a keypad choice should take this page: the chosen game's page, unless it is already showing.
  function navTarget(choice, cfg) {
    const page = choice && cfg.pages?.[choice.game];
    return page && choice.game !== cfg.game ? page : null;
  }
  if (typeof module !== 'undefined' && module.exports) { module.exports = { retime, navTarget }; return; }

  const api = root.PhoneArcade, cfg = root.PHONE_ARCADE_CONFIG || {};
  if (!cfg.syncTokenUrl || !root.Twilio?.Sync || (cfg.game && !api)) return;
  // Game pages show status in the display's connection line; the landing page in #arcade-status.
  const status = text => { if (api) api.setConnection(true, text); else { const el = root.document.getElementById('arcade-status'); if (el) el.textContent = text; } };
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const getJson = async url => { const r = await fetch(url, { method: 'POST', cache: 'no-store' }); const j = await r.json(); if (!r.ok || j.error) throw new Error(j.error || r.status); return j; };
  const bases = new Map();
  const mine = e => (!e.state || e.state.game === cfg.game) && (!e.activity || e.activity.game === cfg.game);

  function apply(e) {
    if (e.state) api.receive({ type: 'snapshot', state: e.state });
    if (e.activity) api.receive({ type: 'activity', ...e.activity });
  }
  function play(item) {
    if (!mine(item)) return; // this page shows only its own game
    if (!bases.has(item.turn)) bases.set(item.turn, Date.now() + 150 - item.at);
    const e = retime(item, bases.get(item.turn));
    setTimeout(() => apply(e), Math.max(0, e.when - Date.now()));
  }
  async function warm() {
    for (let failures = 0; failures < 5;) {
      try {
        const s = await getJson('/warm?phase=status');
        if (s.ready) { status(`Ready · call ${cfg.phoneDisplay || cfg.phoneNumber} and press ${cfg.key || '1 or 2'}`); return; }
        status(`Warming up the model · step ${s.done + 1} of ${s.steps}`);
        await getJson('/warm?phase=step');
      } catch (error) { failures++; status('Warm-up retrying: ' + error.message); await sleep(2000); }
    }
  }
  async function token() { return (await getJson(cfg.syncTokenUrl)).token; }
  (async () => {
    status('Connecting to Twilio Sync…');
    const client = new root.Twilio.Sync.Client(await token());
    client.on('tokenAboutToExpire', async () => client.updateToken(await token()));
    // A caller pressing 1 or 2 at /arcade opens that game's page here. Only new choices count, not the last one.
    const choice = await client.document(cfg.arcade).catch(() => null);
    choice?.on('updated', e => { const page = navTarget(e.data, cfg); if (page) root.location.assign(page); });
    if (cfg.game) {
      // Open the board only if it exists (opening would otherwise create an empty one); missing means a fresh game.
      const board = await client.document({ id: cfg.room, mode: 'open_existing' }).then(d => d.data || {}, () => ({}));
      if (board.state?.game === cfg.game) api.receive({ type: 'bootstrap', events: [{ type: 'snapshot', state: board.state }, ...(board.activity || []).slice(-16).map(a => ({ type: 'activity', ...a }))] });
      const list = await client.list(cfg.events);
      list.on('itemAdded', e => play(e.item.data));
    }
    await warm();
    // Keep the shared model warm while this screen is open, and re-warm if Twilio moved to a new container.
    setInterval(warm, 180000);
  })().catch(error => status('Sync connection failed: ' + error.message));
})(typeof window === 'undefined' ? globalThis : window);
