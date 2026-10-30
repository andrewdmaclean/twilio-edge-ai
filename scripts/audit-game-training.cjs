// Read-only handoff audit: no inference, tokenization, downloads, training or artifact writes.
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {TOOLS}=require('../games/shared/tools');
const root=path.resolve(__dirname,'..');
function summarize(rows) {
  const tasks={},calls={};let malformedCalls=0;
  for(const row of rows) {
    const task=row.task||(row.game?`${row.game}-commands`:'unknown');tasks[task]=(tasks[task]||0)+1;
    const content=row.messages?.filter(m=>m.role==='assistant').at(-1)?.content||'';
    let call=row.expected_call;
    const match=content.match(/^<tool_call>\s*([\s\S]*?)\s*<\/tool_call>$/);
    if(!call&&match){try{call=JSON.parse(match[1]);}catch{malformedCalls++;}}
    const name=call?.name||(content==='<no_call>'?'legacy_no_call':content.startsWith('Thought:')?'legacy_thought_shot':task==='puzzle'?'puzzle_json':'text_or_other');
    const key=`${task}/${name}`;calls[key]=(calls[key]||0)+1;
  }
  return {rows:rows.length,tasks,calls,malformedCalls};
}
function audit() {
  const sources=[
    'games/shared/tools.js','games/shared/commands.js','games/tanks/match.js','games/machine/physics.js',
    'scripts/command-prompt.cjs','scripts/opponent-prompt.cjs','scripts/preview-model.cjs','scripts/play-turn.cjs',
    'scripts/gen-granite-data.cjs','scripts/prepare-granite-commands.cjs','scripts/train-granite-mlx.py',
    'experiments/prompt-variants/i-commands-lora.js',
  ];
  const sourceHashes=Object.fromEntries(sources.map(file=>[file,crypto.createHash('sha256').update(fs.readFileSync(path.join(root,file))).digest('hex')]));
  const datasets={};
  for(const dir of ['data/granite-games','hf/granite-commands-mlx/data','data/lfm-game-tools']) {
    for(const split of ['train','validation','test','fresh']) {
      const file=`${dir}/${split}.jsonl`,absolute=path.join(root,file);
      if(!fs.existsSync(absolute))continue;
      const bytes=fs.readFileSync(absolute,'utf8');
      datasets[file]={sha256:crypto.createHash('sha256').update(bytes).digest('hex'),...summarize(bytes.split('\n').filter(Boolean).map(JSON.parse))};
    }
  }
  const preview=fs.readFileSync(path.join(root,'scripts/preview-model.cjs'),'utf8');
  return {
    generatedAt:new Date().toISOString(),
    scope:'Repository source and local dataset snapshot only. Coverage counts do not establish correctness, model quality, token lengths, or puzzle solvability.',
    runtime:{
      tools:TOOLS,
      opponent:{actions:['fire','move'],output:'JSON {name,arguments,reply}',history:'last six actions and observed shot results',oracleShots:false},
      puzzles:{layoutGeneration:'not implemented in live preview',goal:'first ball enters a bucket',physics:'games/machine/physics.js'},
      adapterSourceInspection:{managedLoraFlagPresent:/['"]--lora['"]/.test(preview),externalServerAdapterStatus:'unknown; controlled by LLAMA_URL server'},
    },
    sourceHashes,datasets,
  };
}
if(require.main===module)process.stdout.write(JSON.stringify(audit(),null,2)+'\n');
module.exports={summarize,audit};
