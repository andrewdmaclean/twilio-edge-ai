(() => {
  'use strict';
  // Playground for a 350M model in a Twilio Function: edit the live setup, chat with it, watch every turn arrive.
  const $ = id => document.getElementById(id);
  const cfg = window.PLAYGROUND || {};
  const store = { get: k => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch {} } };
  // setup.sh prints a link with the key after #, which never reaches the server; keep it, then drop it from the address bar.
  const linked = new URLSearchParams(location.hash.slice(1)).get('key');
  if (linked) { store.set('twilio-llm-key', linked); history.replaceState(null, '', location.pathname); }
  let key = linked || store.get('twilio-llm-key') || '', phone = null, presets = {}, models = [], limits = { system: 2000, fields: 6, examples: 4 }, api = {}, draft = null, dirty = false;
  const SOURCES = { sms: 'SMS', voice: 'Call', api: 'API', playground: 'Playground' };
  const TYPES = [['text', 'text'], ['number', 'number'], ['boolean', 'true / false'], ['choice', 'choice']];
  const el = (tag, attrs = {}, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'class') n.className = v; else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (k === 'value') n.value = v; else if (v !== undefined && v !== null && v !== false) n.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat()) if (kid !== null && kid !== undefined && kid !== false) n.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
    return n;
  };
  async function call(path, body = {}) {
    const r = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key, ...body }) });
    const j = await r.json().catch(() => ({ error: 'Unexpected response (' + r.status + ')' }));
    if (r.status === 401) { askKey('That key did not work.'); throw new Error('Wrong playground key.'); }
    if (!r.ok || j.error) throw new Error(typeof j.error === 'string' ? j.error : j.error?.message || 'HTTP ' + r.status);
    return j;
  }
  let toastTimer;
  function toast(text, bad = false) {
    const t = $('toast'); t.textContent = text; t.className = 'toast' + (bad ? ' bad' : ''); t.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, bad ? 6000 : 3000);
  }
  // Browsers without field-sizing: grow textareas by hand.
  const autoSize = !CSS.supports('field-sizing', 'content');
  const grow = t => { if (autoSize && t.offsetParent) { t.style.height = 'auto'; t.style.height = t.scrollHeight + 2 + 'px'; } };

  // ---- The setup being edited (a draft until Save) -------------------------------------------------------------
  const toDraft = s => ({ ...JSON.parse(JSON.stringify(s)), examples: (s.examples || []).map(([input, output]) => ({ input, output: s.mode === 'json' ? { ...output } : String(output ?? '') })) });
  function setDirty(on) { dirty = on; $('save').disabled = !on; $('dirty-note').hidden = !on; }
  const touch = () => { setDirty(true); countSystem(); };
  function collect() {
    const json = draft.mode === 'json';
    const fields = json ? draft.fields.map(f => ({ name: f.name.trim(), type: f.type, ...(f.type === 'choice' ? { choices: f.choices || [] } : {}) })) : [];
    const examples = draft.examples.filter(ex => ex.input.trim()).map(ex => [ex.input.trim(),
      json ? Object.fromEntries(fields.map(f => [f.name, ex.output[f.name] ?? null])) : String(ex.output).trim()]);
    return { preset: draft.preset, name: presets[draft.preset]?.name || draft.name || 'Custom', system: draft.system, mode: draft.mode, fields,
      grounded: json && draft.grounded, template: json ? draft.template : '', examples, greeting: draft.greeting,
      temperature: Number(draft.temperature), maxTokens: Number(draft.maxTokens), model: draft.model };
  }
  const modelName = id => models.find(m => m.id === id)?.name || id || 'Model';
  function renderModels() {
    const label = m => `${m.name} · ${m.params} · ${m.mb} MB${m.available ? '' : ' (not added)'}`;
    $('model').replaceChildren(...[...models].sort((a, b) => b.available - a.available)
      .map(m => el('option', { value: m.id, selected: m.id === draft.model, disabled: !m.available }, label(m))));
    const missing = models.filter(m => !m.available);
    $('model-note').replaceChildren(...(missing.length ? ['Add a model: ', el('code', {}, `bash services/llm/model.sh add ${missing[0].id}`)] : []));
  }
  function renderAll() {
    $('system').value = draft.system; countSystem();
    $('temperature').value = draft.temperature; $('max-tokens').value = draft.maxTokens;
    $('grounded').checked = Boolean(draft.grounded);
    $('template').value = draft.template || ''; $('greeting').value = draft.greeting || '';
    const known = draft.preset in presets;
    $('preset').replaceChildren(...Object.entries(presets).map(([id, p]) => el('option', { value: id, selected: id === draft.preset }, p.name)),
      known ? null : el('option', { value: draft.preset || 'custom', selected: true }, draft.name || 'Custom'));
    renderModels(); renderMode(); renderFields(); renderExamples(); renderTemplateFields();
    for (const t of document.querySelectorAll('textarea.grow')) grow(t);
  }
  // Roughly what the server checks: the setup (system prompt, field list, examples) must fit ~800 tokens.
  function countSystem() {
    if (!draft) return;
    const c = collect(), fieldText = c.fields.map(f => `${f.name} (${f.type}, or null); `).join('').length + (c.mode === 'json' ? 55 : 0);
    const max = (limits.setupChars || 3200) / 4, tokens = Math.round((c.system.length + fieldText + JSON.stringify(c.examples).length) / 4);
    $('system-count').textContent = `${(c.system.match(/\S+/g) || []).length} words · setup ≈${tokens} of ${max} tokens${tokens > max ? ': too long' : ''}`;
    $('system-count').classList.toggle('over', tokens > max);
    $('system-count').title = 'The system prompt, field list and examples are read once and kept by each Function copy; they must fit about 800 tokens.';
  }
  function renderMode() {
    const json = draft.mode === 'json';
    for (const b of document.querySelectorAll('.seg [data-mode]')) b.setAttribute('aria-checked', String(b.dataset.mode === draft.mode));
    $('json-settings').hidden = !json; $('text-note').hidden = json; $('reply-block').hidden = !json;
    // Text replies are written word by word by the model: about 40 tokens fit in one Function call.
    const cap = json ? limits.jsonTokens || 80 : limits.textTokens || 40;
    $('max-tokens').max = cap;
    $('max-label').title = `Counted in tokens (word pieces, about ¾ of a word). Up to ${cap} in ${json ? 'JSON' : 'Text'} mode: what fits in one Twilio Function call.`;
    if (Number(draft.maxTokens) > cap) { draft.maxTokens = cap; $('max-tokens').value = cap; }
  }
  function renderFields() {
    $('fields').replaceChildren(...draft.fields.map(fieldRow));
    $('add-field').hidden = draft.fields.length >= (limits.fields || 6);
  }
  function fieldRow(f, i) {
    const name = el('input', { class: 'f-name', value: f.name, placeholder: 'field_name', 'aria-label': 'Field name', spellcheck: 'false', autocomplete: 'off' });
    name.addEventListener('input', touch);
    name.addEventListener('change', () => {
      const old = f.name, now = name.value.trim(); if (old === now) return;
      f.name = now;
      for (const ex of draft.examples) if (ex.output && typeof ex.output === 'object') { ex.output[now] = ex.output[old] ?? null; delete ex.output[old]; }
      renderExamples(); renderTemplateFields();
    });
    const type = el('select', { class: 'f-type', 'aria-label': `Type of ${f.name || 'field'}`, onchange: () => {
      f.type = type.value; if (f.type === 'choice') f.choices = f.choices || []; else delete f.choices;
      for (const ex of draft.examples) if (ex.output && typeof ex.output === 'object') ex.output[f.name] = null;
      renderFields(); renderExamples(); touch();
    } }, ...TYPES.map(([v, label]) => el('option', { value: v, selected: v === f.type }, label)));
    const remove = el('button', { type: 'button', class: 'icon', title: 'Remove field', 'aria-label': `Remove field ${f.name}`, onclick: () => {
      draft.fields.splice(i, 1);
      for (const ex of draft.examples) if (ex.output && typeof ex.output === 'object') delete ex.output[f.name];
      renderFields(); renderExamples(); renderTemplateFields(); touch();
    } }, '✕');
    const row = el('div', { class: 'field' }, name, type, remove);
    if (f.type === 'choice') {
      const choices = el('input', { class: 'f-choices', value: (f.choices || []).join(', '), placeholder: 'Choices, comma separated: this_month, this_year', 'aria-label': `Choices for ${f.name}` });
      choices.addEventListener('input', touch);
      choices.addEventListener('change', () => { f.choices = choices.value.split(',').map(x => x.trim()).filter(Boolean); renderExamples(); });
      row.append(choices);
    }
    return row;
  }
  function renderExamples() {
    const list = draft.examples.map(exampleCard);
    $('examples').replaceChildren(...(list.length ? list : [el('p', { class: 'hint' }, 'No examples: the model goes on the system prompt alone.')]));
    $('add-example').hidden = draft.examples.length >= (limits.examples || 4);
    for (const t of $('examples').querySelectorAll('textarea')) grow(t);
  }
  function exampleCard(ex, i) {
    const says = el('textarea', { class: 'grow', rows: 1, maxlength: 200, placeholder: 'What someone says', 'aria-label': `Example ${i + 1}: what they say` });
    says.value = ex.input;
    says.addEventListener('input', () => { ex.input = says.value; grow(says); touch(); });
    let out;
    if (draft.mode === 'json') out = el('div', { class: 'ex-fields' }, ...draft.fields.map(f => valueInput(f, ex, i)));
    else {
      out = el('textarea', { class: 'grow', rows: 1, placeholder: 'What the model should reply', 'aria-label': `Example ${i + 1}: the reply` });
      out.value = ex.output;
      out.addEventListener('input', () => { ex.output = out.value; grow(out); touch(); });
    }
    return el('div', { class: 'example' },
      el('div', { class: 'ex-head' }, `Example ${i + 1}`,
        el('button', { type: 'button', class: 'icon', title: 'Remove example', 'aria-label': `Remove example ${i + 1}`, onclick: () => { draft.examples.splice(i, 1); renderExamples(); touch(); } }, '✕')),
      el('label', { class: 'ex-row' }, el('span', { class: 'ex-k' }, 'They say'), says),
      el('div', { class: 'ex-row' }, el('span', { class: 'ex-k' }, draft.mode === 'json' ? "Model returns (leave empty if they didn't say it)" : 'Model replies'), out));
  }
  function valueInput(f, ex, i) {
    const v = ex.output[f.name] ?? null, label = `Example ${i + 1}: ${f.name}`;
    const set = value => { ex.output[f.name] = value; touch(); };
    let input;
    if (f.type === 'boolean' || f.type === 'choice') {
      const options = f.type === 'boolean' ? ['true', 'false'] : f.choices || [];
      input = el('select', { 'aria-label': label, onchange: () => set(input.value === '' ? null : f.type === 'boolean' ? input.value === 'true' : input.value) },
        el('option', { value: '' }, 'not said'), ...options.map(o => el('option', { value: o, selected: String(v) === o }, o)));
    } else {
      input = el('input', { type: f.type === 'number' ? 'number' : 'text', step: f.type === 'number' ? '1' : undefined, value: v ?? '', placeholder: 'not said', 'aria-label': label, autocomplete: 'off' });
      input.addEventListener('input', () => {
        const raw = input.value.trim();
        set(raw === '' ? null : f.type === 'number' ? (Number.isFinite(Number(raw)) ? Math.round(Number(raw)) : null) : input.value);
      });
    }
    return el('label', { class: 'ex-field' }, el('span', {}, f.name || 'unnamed'), input);
  }
  function renderTemplateFields() {
    const names = draft.fields.map(f => f.name).filter(Boolean);
    $('template-fields').replaceChildren(...(names.length ? [el('span', { class: 'muted small' }, 'Insert')] : []),
      ...names.map(n => el('button', { type: 'button', class: 'chip', onclick: () => insert($('template'), `{${n}}`) }, `{${n}}`)));
  }
  function insert(t, text) {
    const s = t.selectionStart ?? t.value.length, e = t.selectionEnd ?? s;
    t.setRangeText(text, s, e, 'end'); t.focus(); t.dispatchEvent(new Event('input'));
  }

  // ---- Editor wiring ------------------------------------------------------------------------------------------
  const bind = (id, prop, parse = v => v) => $(id).addEventListener('input', () => { draft[prop] = parse($(id).value); grow($(id)); touch(); });
  bind('system', 'system'); bind('template', 'template'); bind('greeting', 'greeting');
  bind('temperature', 'temperature', Number); bind('max-tokens', 'maxTokens', Number);
  $('system').addEventListener('input', countSystem);
  $('grounded').addEventListener('change', () => { draft.grounded = $('grounded').checked; touch(); });
  $('model').addEventListener('change', () => { draft.model = $('model').value; touch(); toast('Save & go live switches the model (about a minute to load on Twilio).'); });
  for (const b of document.querySelectorAll('.seg [data-mode]')) b.addEventListener('click', () => {
    if (draft.mode === b.dataset.mode) return;
    draft.mode = b.dataset.mode;
    if (draft.mode === 'json' && !draft.fields.length) draft.fields = [{ name: 'answer', type: 'text' }];
    for (const ex of draft.examples) ex.output = draft.mode === 'json' ? {} : '';
    renderMode(); renderFields(); renderExamples(); renderTemplateFields(); touch();
    if (draft.mode === 'text') toast('Text mode: the model writes the whole reply. Give each example the reply you want, and say in the system prompt what to write.');
  });
  $('add-field').addEventListener('click', () => {
    draft.fields.push({ name: '', type: 'text' }); renderFields(); renderExamples(); touch();
    $('fields').lastElementChild?.querySelector('.f-name')?.focus();
  });
  $('add-example').addEventListener('click', () => {
    draft.examples.push({ input: '', output: draft.mode === 'json' ? {} : '' }); renderExamples(); touch();
    $('examples').lastElementChild?.querySelector('textarea')?.focus();
  });
  $('preset').addEventListener('change', () => {
    const id = $('preset').value; if (!presets[id]) return;
    if (dirty && !confirm(`Replace your unsaved edits with "${presets[id].name}"?`)) { $('preset').value = draft.preset; return; }
    draft = toDraft({ ...presets[id], preset: id, model: draft.model }); renderAll(); touch(); renderEmptyChat();
  });
  $('save').addEventListener('click', async () => {
    $('save').disabled = true; $('save').textContent = 'Saving…';
    try {
      const r = await call('/config', { action: 'save', setup: collect() });
      draft = toDraft(r.setup); api.model = r.setup.model; renderAll(); setDirty(false); renderEmptyChat(); $('setup-problem').hidden = true;
      toast('Saved. SMS, calls and the API use this setup now.'); warm();
    } catch (e) { setDirty(true); toast(e.message, true); }
    finally { $('save').textContent = 'Save & go live'; }
  });
  addEventListener('beforeunload', e => { if (dirty) e.preventDefault(); });

  // ---- Status and warm-up -------------------------------------------------------------------------------------
  function setStatus(s) {
    const pill = $('status');
    if (s.ready) { pill.textContent = 'Ready'; pill.className = 'status ok'; }
    else { pill.textContent = `Loading the model ${Math.min((s.done ?? 0) + 1, s.steps ?? 1)}/${s.steps ?? '?'}`; pill.className = 'status warn'; }
    pill.title = s.ready ? 'The model is loaded in this Twilio Function' : 'Loading the model into this Twilio Function: about 30 seconds the first time, then it stays loaded.';
  }
  async function pollStatus() { try { setStatus(await (await fetch('/warm', { cache: 'no-store' })).json()); } catch {} }
  let warming = false;
  async function warm() {
    if (warming) return; warming = true;
    try { for (let i = 0; i < 20; i++) { const s = await call('/warm', { phase: 'step' }); setStatus(s); if (s.ready) return; } }
    catch (e) { $('status').textContent = 'Warm-up failed'; toast('Warm-up failed: ' + e.message, true); }
    finally { warming = false; }
  }

  // ---- Chat ---------------------------------------------------------------------------------------------------
  const esc = s => String(s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  // Pretty JSON with light colouring (keys, strings, numbers, null).
  function jsonView(o) {
    const code = document.createElement('code');
    code.innerHTML = esc(JSON.stringify(o, null, 2)).replace(/("(?:[^"\\]|\\.)*")(\s*:)?|\b(-?\d+(?:\.\d+)?)\b|\b(null|true|false)\b/g,
      (m, str, colon, num, lit) => str ? `<span class="${colon ? 'k' : 's'}">${str}</span>${colon || ''}` : num ? `<span class="n">${num}</span>` : `<span class="z">${lit}</span>`);
    return el('pre', { class: 'json' }, code);
  }
  const meta = r => [`${(r.ms / 1000).toFixed(1)} s`, r.promptTokens ? `${r.cachedTokens || 0} of ${r.promptTokens} prompt tokens reused` : null,
    r.passes != null ? `${r.passes} model steps` : null].filter(Boolean).join(' · ');
  const META_HELP = 'Tokens are word pieces (about ¾ of a word). Reused: the setup is read once and kept, so only your new message is read. '
    + 'Model steps: code writes the fixed parts (like the JSON brackets and field names); the model only runs where there is a real choice.';
  function renderEmptyChat() {
    if ($('chat').querySelector('.msg')) return;
    const p = presets[draft?.preset], tries = p?.tries || draft?.examples.map(e => e.input).filter(Boolean) || [];
    $('chat').replaceChildren(el('div', { class: 'empty-chat' },
      el('h3', {}, `${modelName(api.model)}, running inside a Twilio Function`),
      el('p', {}, phone ? `Try a message below. Texting or calling ${phone} gets the same answers, and so does the API.`
        : 'Try a message below. Once deployed, texting or calling your number gets the same answers, and so does the API.'),
      el('div', { class: 'tries' }, ...tries.map(t => el('button', { type: 'button', class: 'try', onclick: () => run(t) }, t)))));
  }
  function answer(card, r) {
    const parts = [el('div', { class: 'who' }, modelName(r.model))];
    if (r.output && typeof r.output === 'object') {
      parts.push(el('div', { class: 'part' }, el('div', { class: 'part-label' }, 'Model output'), jsonView(r.output)));
      parts.push(el('div', { class: 'part' }, el('div', { class: 'part-label' }, 'Reply, filled in by your template'), el('div', { class: 'reply' }, r.reply)));
    } else parts.push(el('div', { class: 'part' }, el('div', { class: 'reply' }, r.reply || '')));
    const notes = { cut: 'Cut short at its last full sentence: the model ran out of time or reached the max reply length.',
      timeout: 'The model ran out of time, so this is the fallback reply.', error: 'The model output could not be used, so this is the fallback reply.' };
    if (notes[r.status]) parts.push(el('p', { class: 'note' }, notes[r.status]));
    parts.push(el('div', { class: 'meta', title: META_HELP }, meta(r)));
    card.replaceChildren(...parts);
  }
  // Run tries what is on screen: unsaved edits go along with the message (texts and calls keep the saved setup).
  async function run(text) {
    text = text.trim(); if (!text || $('run').disabled) return;
    const edits = dirty ? collect() : null;
    $('chat').querySelector('.empty-chat')?.remove();
    $('input').value = ''; $('run').disabled = true;
    const card = el('div', { class: 'msg ai' }, el('div', { class: 'who' }, modelName(api.model)), el('div', { class: 'thinking' }, 'Thinking'));
    $('chat').append(el('div', { class: 'msg user' }, text), card);
    card.scrollIntoView({ block: 'end', behavior: 'smooth' });
    try {
      for (let i = 0; i < 20; i++) {
        const r = await call('/playground-run', { text, ...(edits ? { setup: edits } : {}) });
        if (r.status === 'warming') { setStatus(r); card.lastChild.textContent = `Loading ${modelName(api.model)}, step ${(r.done ?? 0) + 1} of ${r.steps ?? '?'}`; continue; }
        if (r.status === 'reading') { card.lastChild.textContent = `Reading your edits (${r.upto} of ${r.of} tokens)`; continue; }
        setStatus({ ready: true }); answer(card, r);
        if (edits && edits.model !== api.model) card.append(el('p', { class: 'note' }, `Ran on ${modelName(api.model)}: a model change applies after Save & go live.`));
        break;
      }
    } catch (err) { card.replaceChildren(el('div', { class: 'who' }, modelName(api.model)), el('p', { class: 'note' }, 'Error: ' + err.message)); }
    finally { $('run').disabled = false; $('input').focus(); card.scrollIntoView({ block: 'end', behavior: 'smooth' }); }
  }
  $('run-form').addEventListener('submit', e => { e.preventDefault(); run($('input').value); });
  $('input').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); run($('input').value); } });
  $('input').addEventListener('input', () => grow($('input')));
  $('clear').addEventListener('click', () => { $('chat').replaceChildren(); renderEmptyChat(); });

  // ---- Live log: every LLM turn from Sync (hosted) or a local event stream ------------------------------------
  const seen = new Set();
  function addTurn(t) {
    if (!t || seen.has(t.id)) return; seen.add(t.id);
    $('turns').querySelector('.empty')?.remove();
    const time = new Date(t.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' });
    const detail = [['Model', modelName(t.model)], ['Setup', `${t.setup}${t.version ? ' · saved ' + new Date(t.version).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' }) : ''}`],
      ['Call', t.convo], ['Model output', t.output && typeof t.output === 'object' ? JSON.stringify(t.output, null, 1) : t.output], ['Status', t.status], ['Timing', meta(t)]]
      .filter(([, v]) => v !== null && v !== undefined && v !== '')
      .flatMap(([k, v]) => [el('dt', {}, k), el('dd', {}, k === 'Model output' ? el('pre', {}, v) : v)]);
    const row = el('details', { class: 'turn', 'data-source': t.source },
      el('summary', {},
        el('div', { class: 'turn-top' }, el('span', { class: `src src-${t.source}` }, SOURCES[t.source] || t.source), el('span', { class: 'time' }, time), el('span', { class: 'ms' }, `${(t.ms / 1000).toFixed(1)} s`)),
        el('div', { class: 'turn-in' }, t.input),
        el('div', { class: 'turn-out' + (['ok', 'cut'].includes(t.status) ? '' : ' bad') }, (t.reply || t.status) + (t.status === 'cut' ? ' (cut short)' : ''))),
      el('dl', { class: 'turn-detail' }, ...detail));
    $('turns').prepend(row);
    applyFilter();
    if (getComputedStyle($('turns').closest('.pane')).display === 'none') $('log-dot').hidden = false;
  }
  function applyFilter() { const f = $('filter').value; for (const r of $('turns').children) if (r.dataset.source) r.hidden = Boolean(f) && r.dataset.source !== f; }
  $('filter').addEventListener('change', applyFilter);
  const live = (text, ok) => { $('live').textContent = text; $('live').className = 'live' + (ok ? ' ok' : ''); };
  async function startLog() {
    $('turns').replaceChildren(el('div', { class: 'empty' }, 'Nothing yet. Run a message, text or call the number, or use the API.'));
    try {
      if (cfg.eventsUrl) {
        const es = new EventSource(cfg.eventsUrl);
        es.onopen = () => live('live', true); es.onerror = () => live('reconnecting', false);
        es.onmessage = e => { try { addTurn(JSON.parse(e.data)); } catch {} };
        return;
      }
      if (!window.Twilio?.Sync) throw new Error('Sync SDK not loaded');
      const token = async () => (await call('/sync-token')).token;
      const client = new Twilio.Sync.Client(await token());
      client.on('tokenAboutToExpire', async () => client.updateToken(await token()));
      const list = await client.list('turns');
      const page = await list.getItems({ order: 'desc', pageSize: 40 });
      for (const item of [...page.items].reverse()) addTurn(item.data);
      list.on('itemAdded', e => addTurn(e.item.data));
      live('live', true);
    } catch (e) { live('offline', false); console.error(e); }
  }

  // ---- Views (narrow screens show fewer panes) ----------------------------------------------------------------
  function view(v) {
    document.body.dataset.view = v;
    for (const b of document.querySelectorAll('.switch button')) b.setAttribute('aria-pressed', String(b.dataset.view === v));
    if (v === 'log') $('log-dot').hidden = true;
    for (const t of document.querySelectorAll('textarea.grow')) grow(t);
  }
  for (const b of document.querySelectorAll('.switch button')) b.addEventListener('click', () => view(b.dataset.view));

  // ---- Get code -----------------------------------------------------------------------------------------------
  const sample = () => presets[draft?.preset]?.tries?.[0] || 'Hello!';
  const SNIPPETS = {
    curl: () => `curl ${api.base}/chat/completions \\\n  -H "Authorization: Bearer $TWILIO_LLM_API_KEY" \\\n  -H "Content-Type: application/json" \\\n  -d '{"model": "${api.model}", "messages": [{"role": "user", "content": ${JSON.stringify(sample())}}]}'`,
    python: () => `import os\nfrom openai import OpenAI\n\nclient = OpenAI(base_url="${api.base}", api_key=os.environ["TWILIO_LLM_API_KEY"])\nreply = client.chat.completions.create(\n    model="${api.model}",\n    # No system message: uses the live setup. Add one to bring your own.\n    messages=[{"role": "user", "content": ${JSON.stringify(sample())}}],\n)\nprint(reply.choices[0].message.content)`,
    node: () => `import OpenAI from "openai";\n\nconst client = new OpenAI({ baseURL: "${api.base}", apiKey: process.env.TWILIO_LLM_API_KEY });\nconst reply = await client.chat.completions.create({\n  model: "${api.model}",\n  // No system message: uses the live setup. Add one to bring your own.\n  messages: [{ role: "user", content: ${JSON.stringify(sample())} }],\n});\nconsole.log(reply.choices[0].message.content);`,
  };
  let tab = 'curl';
  const showCode = () => { $('code').textContent = SNIPPETS[tab](); for (const b of document.querySelectorAll('[data-tab]')) b.setAttribute('aria-selected', String(b.dataset.tab === tab)); };
  // Where the key lives: the deploy folder's .env (setup.sh made it), or "local" on a Mac.
  const keySetup = () => (cfg.local ? 'export TWILIO_LLM_API_KEY=local'
    : 'export TWILIO_LLM_API_KEY=$(grep ^API_TOKEN= .deploy/llm/.env | cut -d= -f2-)   # run in the twilio-llm repo');
  $('code-button').addEventListener('click', () => { $('key-setup').textContent = keySetup(); showCode(); $('code-dialog').showModal(); });
  for (const b of document.querySelectorAll('[data-tab]')) b.addEventListener('click', () => { tab = b.dataset.tab; showCode(); });
  $('copy').addEventListener('click', async () => { try { await navigator.clipboard.writeText($('code').textContent); $('copy').textContent = 'Copied'; setTimeout(() => { $('copy').textContent = 'Copy'; }, 1500); } catch {} });

  // ---- Start --------------------------------------------------------------------------------------------------
  function askKey(message = '') { $('login-error').textContent = message; if (!$('login').open) $('login').showModal(); }
  $('login-form').addEventListener('submit', e => { e.preventDefault(); key = $('key').value.trim(); store.set('twilio-llm-key', key); $('login').close(); load(); });
  let started = false;
  async function load() {
    if (!key) return askKey();
    try {
      const r = await call('/config');
      presets = r.presets; models = r.models || []; limits = { ...limits, ...r.limits }; api = { base: r.apiBase, model: r.setup.model };
      phone = r.phone || null;
      if (phone) { $('phone').textContent = `Text or call ${phone}`; $('phone').hidden = false; }
      // A saved setup a later update no longer accepts: texts and calls use the default; load it here to fix and save.
      const problem = r.setup.problem;
      draft = toDraft(problem ? { ...r.setup.saved, examples: Array.isArray(r.setup.saved?.examples) ? r.setup.saved.examples : [] } : r.setup);
      renderAll(); setDirty(Boolean(problem)); renderEmptyChat();
      $('setup-problem').hidden = !problem;
      if (problem) $('setup-problem').textContent = `Your saved setup no longer passes the checks: ${problem} Texts, calls and the API use the default setup until you fix it and Save & go live.`;
      if (started) return; started = true;
      startLog(); setInterval(pollStatus, 15000);
      const s = await (await fetch('/warm', { cache: 'no-store' })).json(); setStatus(s); if (!s.ready) warm();
    } catch (e) { if (e.message !== 'Wrong playground key.') toast(e.message, true); }
  }
  view('chat');
  load();
})();
