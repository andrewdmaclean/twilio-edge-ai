const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const assert=require('node:assert/strict');
const {finalCompletion,VERSION}=require('./training-contract.cjs');
const {buildCommandPrompt}=require('./command-prompt.cjs');
const {buildOpponentPrompt,validateOpponentPlan}=require('./opponent-prompt.cjs');
const {apply}=require('./preview-game.cjs');
const {resolveShot,resolveMove}=require('../games/tanks/match');
const {verifyPuzzle}=require('./verified-puzzle.cjs');
function verify(data){
  const manifest=JSON.parse(fs.readFileSync(path.join(data,'manifest.json'))),families=new Map(),inputs=new Set();
  const report={version:VERSION,data,verifiedAt:new Date().toISOString(),splits:{}};
  for(const [split,info]of Object.entries(manifest.splits)){
    const bytes=fs.readFileSync(path.join(data,split+'.jsonl'));
    assert.equal(createHash('sha256').update(bytes).digest('hex'),info.sha256);
    const rows=bytes.toString().trim().split('\n').map(JSON.parse),stats={count:rows.length,commands:0,opponent:0,puzzles:0,opponentFire:0,opponentMove:0};
    assert.equal(rows.length,info.rows);
    for(const row of rows){
      assert.equal(row.version,VERSION);assert.equal(row.split,split);
      if(families.has(row.family))assert.equal(families.get(row.family),split);families.set(row.family,split);
      const {input}=finalCompletion(row),key=row.task+'|'+JSON.stringify(input);
      assert.equal(inputs.has(key),false);inputs.add(key);
      if(row.task.endsWith('commands')){
        stats.commands++;
        assert.deepEqual(buildCommandPrompt(row.state.game,input.at(-1).content,row.state,{version:VERSION}).messages,input);
        assert.deepEqual(JSON.parse(row.messages.at(-1).content.match(/<tool_call>\s*([\s\S]*?)\s*<\/tool_call>/)[1]),row.gold);
        assert.equal(apply(row.state,row.gold).applied,row.expectedApplied);
      }else if(row.task==='opponent-v2'){
        stats.opponent++;stats[row.gold.name==='fire'?'opponentFire':'opponentMove']++;
        assert.deepEqual(buildOpponentPrompt(row.state).messages,input);assert.equal(validateOpponentPlan(row.gold,row.state),true);
        const result=row.gold.name==='fire'?resolveShot(row.state,1,row.gold.arguments):resolveMove(row.state,1,row.gold.arguments);
        // JSON canonicalizes the simulator's possible -0 miss to 0 on disk.
        assert.deepEqual(row.observedResult,JSON.parse(JSON.stringify(row.gold.name==='fire'?result.state.lastShots[1]:{x:result.state.players[1].x})));
      }else if(row.task==='puzzle-v2'){
        stats.puzzles++;const witness=verifyPuzzle(row.gold,row.witness);assert.equal(witness.valid,true,witness.reason);
      }else throw Error('Unknown task '+row.task);
    }
    report.splits[split]=stats;
  }
  report.pass=true;return report;
}
if(require.main===module){const result=verify(process.argv[2]||'hf/game-training-v2.1');const out=process.argv[3];if(out){if(fs.existsSync(out))throw Error('Verification report exists');fs.writeFileSync(out,JSON.stringify(result,null,2)+'\n');}console.log(JSON.stringify(result,null,2));}
module.exports={verify};
