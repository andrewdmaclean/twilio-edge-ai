const test=require('node:test'),assert=require('node:assert/strict');
const llm=require('../services/llm/lib/llm.cjs');
const {parseGbnf,advance,complete}=require('../scripts/guided-decode.cjs');
const accepts=(grammar,text)=>{const g=parseGbnf(grammar),s=advance(g,[{node:g.root,rest:null}],text);return s.length>0&&complete(g,s);};
test('every preset is a valid setup, and its examples fit its own grammar exactly as the prompt writes them',()=>{
  for(const [id,p] of Object.entries(llm.PRESETS)){
    const setup=llm.validateConfig(p);
    if(setup.mode!=='json')continue;
    const grammar=llm.fieldsGrammar(setup.fields),msgs=llm.setupMessages(setup,'hi');
    for(const m of msgs.filter(m=>m.role==='assistant'))assert.ok(accepts(grammar,m.content),`${id}: ${m.content}`);
  }
});
test('the JSON grammar enforces field order, types, choices and null',()=>{
  const fields=[{name:'name',type:'text'},{name:'budget',type:'number'},{name:'vip',type:'boolean'},{name:'when',type:'choice',choices:['now','later']}];
  const g=llm.fieldsGrammar(fields);
  assert.ok(accepts(g,'{"name":"Priya","budget":20000,"vip":true,"when":"now"}'));
  assert.ok(accepts(g,'{"name":null,"budget":null,"vip":null,"when":null}'));
  assert.ok(!accepts(g,'{"budget":1,"name":"x","vip":true,"when":"now"}'),'order');
  assert.ok(!accepts(g,'{"name":"x","budget":"lots","vip":true,"when":"now"}'),'number');
  assert.ok(!accepts(g,'{"name":"x","budget":1,"vip":true,"when":"soon"}'),'choice');
  assert.ok(accepts(llm.TEXT_GRAMMAR,'Hi Ana, see you Tuesday at 3pm!'));assert.ok(!accepts(llm.TEXT_GRAMMAR,'two\nlines'));
});
test('the reply template fills, formats, falls back and drops empty sections',()=>{
  const t=llm.PRESETS.callback.template;
  assert.equal(llm.render(t,{name:'maya',topic:'my delivery',time:'after 3pm'}),'Thanks Maya! You requested a callback about my delivery after 3pm. Is that right?');
  assert.equal(llm.render(t,{name:null,topic:'a refund',time:null}),'Thanks! You requested a callback about a refund. Is that right?');
  assert.equal(llm.render('{team:upper?SUPPORT}',{team:null}),'SUPPORT');
  assert.equal(llm.render('{team:upper?SUPPORT}',{team:'sales'}),'SALES');
  assert.equal(llm.render(llm.PRESETS['lead-capture'].template,{name:'Tom',company:'Redwood Labs',budget:8000}),'Thanks Tom! We have noted Redwood Labs, budget $8000. Someone will be in touch.');
});
test('grounding keeps only words the person said',()=>{
  const fields=llm.PRESETS.callback.fields;
  assert.deepEqual(llm.ground({name:'Maya',topic:'a refund',time:'after 3pm'},fields,"Maya, please call after 3pm"),{name:'Maya',topic:null,time:'after 3pm'});
});
test('setup validation rejects what the model cannot be held to, and clamps settings',()=>{
  const base=llm.PRESETS.callback;
  assert.throws(()=>llm.validateConfig({...base,system:''}),/System prompt/);
  assert.throws(()=>llm.validateConfig({...base,fields:[{name:'Job Title',type:'text'}]}),/Field names/);
  assert.throws(()=>llm.validateConfig({...base,fields:[{name:'x',type:'choice',choices:['only']}]}),/choices/);
  assert.throws(()=>llm.validateConfig({...base,examples:[['hi',{name:'x',power:'flight'}]]}),/does not match/);
  assert.throws(()=>llm.validateConfig({...llm.PRESETS.blank,examples:[['hi','  ']]}),/add the reply/,'text mode: an example needs a reply');
  const s=llm.validateConfig({...base,temperature:9,maxTokens:999});
  assert.equal(s.temperature,1);assert.equal(s.maxTokens,80);
});
test('an OpenAI json_schema becomes fields; unsupported shapes are refused',()=>{
  const fields=llm.schemaToFields({type:'object',properties:{city:{type:'string'},days:{type:['integer','null']},mood:{enum:['happy','sad']}}});
  assert.deepEqual(fields,[{name:'city',type:'text'},{name:'days',type:'number'},{name:'mood',type:'choice',choices:['happy','sad']}]);
  assert.throws(()=>llm.schemaToFields({type:'object',properties:{tags:{type:'array'}}}),/supported/);
});
test('text replies: capped at 40 tokens (what fits in a Function call); cut-short text ends at its last full sentence',()=>{
  assert.equal(llm.validateConfig({...llm.PRESETS.blank,maxTokens:80}).maxTokens,40);
  assert.equal(llm.validateConfig({...llm.PRESETS.blank,maxTokens:undefined}).maxTokens,40);
  assert.equal(llm.validateConfig({...llm.PRESETS.callback,maxTokens:80}).maxTokens,80,'JSON keeps 80');
  assert.equal(llm.cutShort('Sauvignon Blanc is crisp. Chardonnay is richer and often aged in oak, which gives it a'),'Sauvignon Blanc is crisp.');
  assert.equal(llm.cutShort('Try a dry Riesling! It goes well with'),'Try a dry Riesling!');
  assert.equal(llm.cutShort('A crisp white like Sauvignon Blanc pairs with goat'),'A crisp white like Sauvignon Blanc pairs with…');
  assert.equal(llm.cutShort('Sure, wine'),'','too little to send');
});
test('a setup must fit what a Function caches (~800 tokens), and warm-up covers all of it',()=>{
  assert.throws(()=>llm.validateConfig({...llm.PRESETS.blank,system:'x'.repeat(1900),examples:[['a'.repeat(200),'b'.repeat(400)],['a'.repeat(200),'b'.repeat(400)],['a'.repeat(200),'b'.repeat(400)]]}),/too long for a Function/);
  for(const p of Object.values(llm.PRESETS))assert.ok(llm.validateConfig(p));
  const {warmPlan,MODELS,isDecision}=require('../services/llm/lib/models.cjs');
  for(const id of Object.keys(MODELS))if(isDecision(id))assert.deepEqual(warmPlan(id),[],`${id}: a decision model keeps no prompt`);else assert.ok(warmPlan(id).at(-1)[1]>=900,id);
});
test('Sync: a missing document is null; any other failure throws (so a hiccup is never read as "nothing saved")',async()=>{
  const {createSync}=require('../runtime/twilio/sync.cjs');
  const fake=status=>createSync({accountSid:'AC',authToken:'t',serviceSid:'IS',fetchImpl:async()=>({status,json:async()=>({data:{a:1},revision:'1'})})});
  assert.equal(await fake(404).getDoc('config'),null);
  assert.deepEqual((await fake(200).getDoc('config')).data,{a:1});
  await assert.rejects(fake(503).getDoc('config'),/503/);
});

test('callback examples precede the new message and omit missing details from the reply', () => {
  const setup = llm.validateConfig(llm.DEFAULT);
  const input = 'Please call me tomorrow';
  const [system, ...turns] = llm.setupMessages(setup, input);
  assert.equal(system.role, 'system');
  assert.deepEqual(turns, setup.examples.flatMap(([message, fields]) => [
    { role: 'user', content: message },
    { role: 'assistant', content: JSON.stringify(fields) },
  ]).concat({ role: 'user', content: input }));
  const fields = llm.ground({ name: 'Sam', topic: 'a refund', time: 'tomorrow' }, setup.fields, input);
  assert.deepEqual(fields, { name: null, topic: null, time: 'tomorrow' });
  assert.equal(llm.render(setup.template, fields), 'Thanks! You requested a callback tomorrow. Is that right?');
});
