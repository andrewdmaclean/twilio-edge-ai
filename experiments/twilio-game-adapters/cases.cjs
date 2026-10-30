// Fixed test cases for the one-server, three-adapter Twilio check, built with the game's own prompt code.
// Adapter ids follow the --lora order: 0 commands, 1 TWILL, 2 designer. Each task keeps its own slot (prompt cache).
const fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'../..');
const {buildCommandPrompt}=require(root+'/scripts/command-prompt.cjs');
const {toolCallGrammar}=require(root+'/games/shared/grammars');
const {opponentPrompt}=require(root+'/scripts/opponent-prompt.cjs');
const {prompt:designerPrompt,}=require(root+'/scripts/gen-puzzle-training-v5.cjs');
const {grammar:designerGrammar,campaign}=require(root+'/scripts/puzzle-designer.cjs');
const rows=f=>fs.readFileSync(path.join(root,f),'utf8').trim().split('\n').map(JSON.parse);
const pick=(xs,n)=>Array.from({length:n},(_,i)=>xs[Math.floor(i*xs.length/n)]);
function cases(){
  const out=[];
  for(const row of pick(rows('hf/game-training-v3/fresh.jsonl'),6)){
    const {messages,tools,passTools}=buildCommandPrompt(row.state.game,row.messages?.find(m=>m.role==='user')?.content??row.input,row.state,{version:'phone-arcade-v2'});
    out.push({task:'command',game:row.state.game,adapter:0,slot:0,messages,tools:passTools===false?undefined:tools,grammar:toolCallGrammar(tools),nPredict:160,temperature:0,seed:350,gold:row.gold??null});
  }
  for(const row of pick(rows('hf/twill-training-v5/validation.jsonl'),4)){
    const p=opponentPrompt(row.state,'twill-notebook-v1');
    out.push({task:'twill',adapter:1,slot:1,messages:p.messages,grammar:p.grammar,nPredict:120,temperature:.45,seed:350,gold:row.gold});
  }
  for(const level of [2,5,12,30]){
    const r=campaign(level);
    out.push({task:'designer',adapter:2,slot:2,level,messages:designerPrompt(level,r.difficulty,r.answer,r.spares),grammar:designerGrammar(),nPredict:140,temperature:.8,seed:350+3*level});
  }
  return out;
}
module.exports={cases};
if(require.main===module)fs.writeFileSync(process.argv[2]||path.join(__dirname,'cases.json'),JSON.stringify(cases())+'\n');
