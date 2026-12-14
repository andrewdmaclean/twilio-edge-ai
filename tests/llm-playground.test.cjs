const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { DEFAULT, PRESETS, LIMITS, validateConfig } = require('../services/llm/lib/llm.cjs');
const { MODELS, describe, isDecision } = require('../services/llm/lib/models.cjs');
const asset = ext => fs.readFileSync(path.join(__dirname, '../services/llm/assets/playground.' + ext), 'utf8');
const html = asset('html'), script = new vm.Script(asset('js'), { filename: 'playground.js' });

// Exercise the shipped page script without a browser, network, model, or DOM dependency.
class Control extends EventTarget {
  children = [];
  dataset = {};
  classList = { toggle() {} };
  append(child) { this.children.push(child); }
  replaceChildren(...children) { this.children = children; }
  setAttribute(name, value) { this[name] = value; }
  querySelectorAll() { return []; }
  querySelector() { return null; }
  showModal() { this.open = true; }
  fire(type) { this.dispatchEvent(new Event(type)); }
}
const settle = () => new Promise(resolve => setImmediate(resolve));
function session(installed = [DEFAULT.model, 'julia-1']) {
  const storage = new Map(), saves = [];
  const models = Object.keys(MODELS).map(id => ({ ...describe(id), available: installed.includes(id) }));
  let setup = DEFAULT;
  async function fetch(url, options) {
    if (url === '/warm') return Response.json({ ready: true });
    assert.equal(url, '/config');
    const body = JSON.parse(options.body);
    if (body.action === 'save') {
      setup = validateConfig(body.setup);
      saves.push(setup);
    }
    return Response.json({ setup, presets: PRESETS, models, limits: LIMITS, apiBase: '/v1' });
  }
  async function open(pathname) {
    assert.ok(html.includes('href="' + pathname + '"'));
    const controls = new Map(Array.from(html.matchAll(/\bid="([^"]+)"/g), m => [m[1], new Control()]));
    const get = id => controls.get(id);
    const events = new Control();
    const document = {
      body: new Control(), getElementById: get, createElement: () => new Control(), createTextNode: String,
      querySelector: () => new Control(), querySelectorAll: () => [],
    };
    script.runInNewContext({
      document, Node: Control, window: { PLAYGROUND: { local: true, eventsUrl: '/events' } },
      location: { pathname, hash: '' }, URLSearchParams, CSS: { supports: () => true },
      localStorage: { getItem: () => 'local', setItem() {} },
      sessionStorage: { getItem: k => storage.get(k), setItem: (k, v) => storage.set(k, v) },
      addEventListener: events.addEventListener.bind(events), fetch, EventSource: class {},
      setInterval() {}, setTimeout() {}, clearTimeout() {}, console,
    });
    await settle();
    assert.equal(get('toast').textContent, undefined, 'page initialization failed');
    return { get, leave: () => events.fire('pagehide'), values: id => get(id).children.filter(child => child instanceof Control).map(option => option.value) };
  }
  return { open, saves };
}

test('each page offers its own presets, models, editor and API example', async () => {
  const { open, saves } = session();
  for (const decision of [false, true]) {
    const { get, values } = await open(decision ? '/systemone.html' : '/playground.html');
    assert.deepEqual(values('preset'), Object.keys(PRESETS).filter(id => (PRESETS[id].mode === 'decide') === decision));
    assert.deepEqual(values('model').sort(), Object.keys(MODELS).filter(id => isDecision(id) === decision).sort());
    assert.equal(get('questions-block').hidden, !decision);
    assert.equal(get('examples-block').hidden, decision);
    assert.equal(get('system-block').hidden, decision);
    get('code-button').fire('click');
    assert.match(get('code').textContent, decision ? /\/v1\/systemone/ : /\/v1\/chat\/completions/);
  }
  assert.equal(saves.length, 0);
});

test('navigation preserves separate drafts and only Save & go live switches the model', async () => {
  const { open, saves } = session();
  const llm = await open('/playground.html');
  assert.equal(llm.get('system').value, PRESETS.callback.system);
  assert.equal(llm.get('examples').children.length, PRESETS.callback.examples.length);
  llm.get('system').value = 'Extract callback details.';
  llm.get('system').fire('input');
  llm.get('input').value = 'Call me Friday';
  llm.leave();
  const decision = await open('/systemone.html');
  assert.equal(decision.get('input').value, '');
  assert.equal(decision.get('run').disabled, true);
  assert.equal(decision.get('save').disabled, false);
  assert.equal(saves.length, 0);
  decision.get('save').fire('click');
  await settle();
  assert.equal(saves.length, 1);
  assert.equal(saves[0].model, 'julia-1');
  assert.equal(decision.get('run').disabled, false);
  decision.leave();
  const back = await open('/playground.html');
  assert.equal(back.get('system').value, 'Extract callback details.');
  assert.equal(back.get('input').value, 'Call me Friday');
  assert.equal(back.get('run').disabled, true);
  back.get('save').fire('click');
  await settle();
  assert.equal(saves[1].model, DEFAULT.model);
  assert.equal(saves[1].system, 'Extract callback details.');
  assert.deepEqual(saves[1].examples, PRESETS.callback.examples);
});

test('without a decision model the page explains installation and blocks activation', async () => {
  const { open } = session([DEFAULT.model]);
  const { get } = await open('/systemone.html');
  assert.equal(get('model-help').open, true);
  assert.match(get('dirty-note').textContent, /model\.cjs fetch (julia-1|laya-multilingual)/);
  assert.equal(get('save').disabled, true);
  assert.equal(get('run').disabled, true);
});
