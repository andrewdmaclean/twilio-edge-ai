const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const contract = require('../assets/ui/state.js');
function display(hash = '') {
  const elements = new Map();
  const element = () => ({ textContent: '', innerHTML: '', hidden: false, attrs: {}, dataset: {}, classList: {toggle(){}}, addEventListener(){}, setAttribute(k,v){this.attrs[k]=v;}, querySelector(){return element();} });
  const tabs = ['tanks','machine'].map(game => Object.assign(element(),{dataset:{game}}));
  const context = { structuredClone, URL, location: {hash,href:'http://localhost:3001/',origin:'http://localhost:3001'}, history:{replaceState(){}}, document:{getElementById(id){if(!elements.has(id))elements.set(id,element());return elements.get(id);},querySelectorAll(){return tabs;}}, window:{PhoneArcadeState:contract,addEventListener(){}} };
  vm.runInNewContext(fs.readFileSync(require.resolve('../assets/ui/app.js'),'utf8'),context);
  return {api:context.window.PhoneArcade,elements};
}
test('both preview boards satisfy the authoritative state contract', () => {
  for (const state of Object.values(contract.previews)) assert.equal(contract.validateSnapshot(state),true);
});
test('malformed game events cannot inject SVG attributes or invalid board values', () => {
  for (const change of [s=>s.players[0].x='0" onload="bad',s=>s.players[0].health=101,s=>s.wind=NaN,s=>s.players[0].angle=-1,s=>s.trajectory=[[Infinity,0]]]) {
    const s=structuredClone(contract.previews.tanks);change(s);assert.equal(contract.validateSnapshot(s),false);
  }
  const s=structuredClone(contract.previews.machine);s.parts[0].part='script';assert.equal(contract.validateSnapshot(s),false);
});
test('display starts disconnected, without a fabricated phone number or game action', () => {
  const {api,elements}=display();
  assert.equal(elements.get('phone-number').hidden,true);
  assert.equal(elements.get('board-status').textContent,'PREVIEW');
  assert.equal(elements.get('turn-title').textContent,'The battlefield is ready.');
  assert.equal(api.receive({type:'fire',angle:45,power:70}),false);
  assert.equal(api.receive({type:'snapshot',state:{game:'tanks'}}),false);
});
test('authoritative snapshots update health, board and phone feedback safely', () => {
  const {api,elements}=display();
  const state=structuredClone(contract.previews.tanks);
  Object.assign(state,{status:'your turn',title:'Your turn.',detail:'The last shot landed short.'});
  state.players[0].health=65;state.players[1].name='<script>x</script>';
  assert.equal(api.receive({type:'snapshot',state}),true);
  assert.match(elements.get('scoreboard').innerHTML,/65/);
  assert.doesNotMatch(elements.get('scene').innerHTML,/<script>/);
  assert.equal(elements.get('turn-title').textContent,'Your turn.');
});
test('activity stays scoped to each game and escapes phone messages', () => {
  const {api,elements}=display();
  assert.equal(api.receive({type:'activity',game:'machine',text:'run',label:'RECEIVED'}),true);
  assert.match(elements.get('activity-list').innerHTML,/WAITING FOR PHONE/);
  assert.equal(api.receive({type:'activity',game:'tanks',text:'<img onerror=bad>',label:'RECEIVED'}),true);
  assert.match(elements.get('activity-list').innerHTML,/&lt;img/);
  assert.doesNotMatch(elements.get('activity-list').innerHTML,/<img/);
});
test('phone configuration accepts real international numbers and rejects URL injection', () => {
  const {api,elements}=display();
  api.configure({phoneNumber:'javascript:alert(1)',roomCode:'<bad>'});
  assert.equal(elements.get('phone-number').hidden,true);
  assert.equal(elements.get('session-line').hidden,true);
  api.configure({phoneNumber:'+15551234567',roomCode:'ABCD'});
  assert.equal(elements.get('phone-number').href,'sms:+15551234567');
  assert.equal(elements.get('session-code').textContent,'ABCD');
  assert.equal(api.connect('https://elsewhere.example/events'),false);
});

test('machine view renders authoritative part placements and objective', () => {
  const {api,elements}=display('#machine');
  assert.equal(elements.get('game-title').textContent,'The Incredible Machine');
  const state=structuredClone(contract.previews.machine);
  Object.assign(state,{status:'building',title:'Fan placed.',detail:'Call or text to run the machine.'});
  state.parts.push({part:'fan',x:9,y:7});
  assert.equal(api.receive({type:'snapshot',state}),true);
  assert.match(elements.get('scene').innerHTML,/FAN/);
  assert.equal(elements.get('board-status').textContent,'BUILDING');
  assert.match(elements.get('scoreboard').innerHTML,/Get the ball into the bucket/);
});
test('preview input eligibility ends when a live transport connects',()=>{
  const {api}=display();assert.equal(api.isPreview('tanks'),true);
  api.setConnection(true);assert.equal(api.isPreview('tanks'),false);
  api.setConnection(false);assert.equal(api.isPreview('tanks'),true);
  api.configure({phoneNumber:'+15551234567'});assert.equal(api.isPreview('tanks'),false);
});
test('mock connection keeps preview input enabled; live connection disables it',()=>{
  const {api}=display();api.setConnection(true,'Mock Sync',{previewTransport:true});
  assert.equal(api.isPreview('tanks'),true);api.setConnection(true,'Live Sync');assert.equal(api.isPreview('tanks'),false);
});
test('reconnect bootstrap replaces recent activity rather than duplicating messages',()=>{
  const {api,elements}=display();const bootstrap={type:'bootstrap',events:[{type:'snapshot',state:contract.previews.tanks},{type:'activity',game:'tanks',text:'one move',label:'PREVIEW'}]};
  assert.equal(api.receive(bootstrap),true);assert.equal(api.receive(bootstrap),true);
  assert.equal((elements.get('activity-list').innerHTML.match(/one move/g)||[]).length,1);
  assert.equal(api.receive({type:'bootstrap',events:[{type:'bootstrap',events:[]}]}),false);
});
test('opponent replies render as text and input locks during live turn phases',()=>{
  const {api,elements}=display();const state=structuredClone(contract.previews.tanks);
  state.phase='opponent-thinking';state.opponent={source:'model',reply:'<script>hello</script>'};
  assert.equal(api.receive({type:'snapshot',state}),true);assert.equal(api.canCommand('tanks'),false);
  assert.equal(elements.get('opponent-reply').textContent,'<script>hello</script>');
  assert.equal(api.isPreview('tanks'),true);state.phase='ready';api.receive({type:'snapshot',state});assert.equal(api.canCommand('tanks'),true);
});
test('machine inventory lists fixed parts, placed parts and remaining bin separately',()=>{
  const {api,elements}=display('#machine');const s=structuredClone(contract.previews.machine);
  s.parts.push({part:'fan',x:2,y:4});s.bin=s.bin.filter(p=>p!=='fan');
  api.receive({type:'snapshot',state:s});
  assert.equal(elements.get('parts-inventory').hidden,false);
  assert.match(elements.get('fixed-parts').innerHTML,/bucket/);assert.doesNotMatch(elements.get('fixed-parts').innerHTML,/fan/);
  assert.match(elements.get('placed-parts').innerHTML,/fan/);assert.match(elements.get('placed-parts').innerHTML,/cell 2, 4/);
  assert.doesNotMatch(elements.get('bin-parts').innerHTML,/fan/);
});
test('machine inventory respects explicit fixedCount on variable layouts',()=>{
  const {api,elements}=display('#machine'),s=structuredClone(contract.previews.machine);
  s.parts=[s.parts[0],s.parts[2],{part:'fan',x:2,y:4}];s.fixedCount=2;
  assert.equal(api.receive({type:'snapshot',state:s}),true);
  assert.match(elements.get('fixed-parts').innerHTML,/bucket/);
  assert.doesNotMatch(elements.get('fixed-parts').innerHTML,/fan/);
  assert.match(elements.get('placed-parts').innerHTML,/fan/);
});
test('a single-game page (hosted /machine.html) shows only its game: no tabs, LIVE, its own key and number', () => {
  const elements = new Map(), listeners = [];
  const element = () => ({ textContent: '', innerHTML: '', hidden: false, attrs: {}, dataset: {}, classList: {toggle(){}}, addEventListener(){}, setAttribute(k,v){this.attrs[k]=v;}, querySelector(){return element();} });
  const tabs = ['tanks','machine'].map(game => Object.assign(element(),{dataset:{game},addEventListener(t){listeners.push(t);}}));
  const nav = element();
  const config = { game: 'machine', phoneNumber: '+16137045493', phoneDisplay: '(613) 704-5493', contact: 'call' };
  const context = { structuredClone, URL, location: {hash:'#tanks',href:'http://x/machine.html#tanks',origin:'http://x'}, history:{replaceState(){}},
    document:{getElementById(id){if(!elements.has(id))elements.set(id,element());return elements.get(id);},querySelectorAll(){return tabs;},querySelector(sel){return sel==='.game-tabs'?nav:null;}},
    window:{PhoneArcadeState:contract,PHONE_ARCADE_CONFIG:config,addEventListener(t){listeners.push('window:'+t);}} };
  vm.runInNewContext(fs.readFileSync(require.resolve('../assets/ui/app.js'),'utf8'),context);
  assert.equal(elements.get('game-title').textContent,'The Incredible Machine','ignores the #tanks hash');
  assert.equal(nav.attrs.hidden,'','tabs hidden');
  assert.equal(elements.get('board-status').textContent,'LIVE');
  assert.match(elements.get('join-instruction').textContent,/press 2 for The Incredible Machine/);
  assert.equal(elements.get('phone-number').textContent,'(613) 704-5493');assert.equal(elements.get('phone-number').href,'tel:+16137045493');
  assert.ok(!listeners.includes('click')&&!listeners.includes('window:hashchange'),'no tab switching');
});
