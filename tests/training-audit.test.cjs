const test=require('node:test');
const assert=require('node:assert/strict');
const {summarize}=require('../scripts/audit-game-training.cjs');
test('training audit reads final targets instead of counting in-context demonstrations',()=>{
  const result=summarize([{task:'machine-commands',messages:[
    {role:'user',content:'example'},
    {role:'assistant',content:'<tool_call>\n{"name":"place","arguments":{}}\n</tool_call>'},
    {role:'user',content:'move the fan left'},
    {role:'assistant',content:'<tool_call>\n{"name":"adjust","arguments":{"part":"fan","direction":"left","distance":1}}\n</tool_call>'},
  ]},{task:'opponent',messages:[{role:'assistant',content:'Thought: try again\nShot: angle 45, power 60'}]}]);
  assert.equal(result.calls['machine-commands/adjust'],1);
  assert.equal(result.calls['machine-commands/place'],undefined);
  assert.equal(result.calls['opponent/legacy_thought_shot'],1);
});
