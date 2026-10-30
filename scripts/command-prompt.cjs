const {TOOLS,SYSTEM}=require('../games/shared/tools');
const {normalize}=require('../games/shared/commands');
const {previews}=require('../assets/ui/state');
function buildCommandPrompt(game,text,state,options={}) {
  if(['phone-arcade-v2','phone-arcade-v3','phone-arcade-v4'].includes(options.version))return require('./training-contract.cjs').compactCommandPrompt(game,text,state,options.version);
  const task=game==='tanks'?'tanks-commands':'machine-commands',tools=TOOLS[task];
  let system=SYSTEM[task]+' Copy only explicit values. Missing required values must be null. Greetings and unrelated text use not_a_command. Available tools: '+JSON.stringify(tools);
  const messages=[{role:'system',content:system}];
  let board;
  if(game==='machine'&&state) {
    const fixed=state.fixedCount??previews.machine.parts.length;
    board={goal:state.goal,fixed:state.parts.slice(0,fixed),placed:state.parts.slice(fixed),available:state.bin,lastRun:state.simulation||null};
    system+=' Use the current board to distinguish available parts from placed parts. adjust moves a placed part by direction; distance defaults to 1 cell if the player gives none. place can reposition an existing movable part relative to an anchor. Fixed parts cannot move. Do not run unless asked.';
    messages[0].content=system;
    const example=(text,call)=>messages.push({role:'user',content:text},{role:'assistant',content:`<tool_call>\n${JSON.stringify(call).replace(/":/g,'": ').replace(/,"/g,', "')}\n</tool_call>`});
    example('Put the fan below the ball',{name:'place',arguments:{part:'fan',relation:'below',anchor:'ball'}});
    example('Move the fan left',{name:'adjust',arguments:{part:'fan',direction:'left',distance:1}});
    example('Move the fan up 2 cells',{name:'adjust',arguments:{part:'fan',direction:'up',distance:2}});
    example('Move the fan',{name:'ask_player',arguments:{question:'Which direction should the fan move?'}});
    messages.push({role:'system',content:'Current authoritative board: '+JSON.stringify(board)});
  }
  messages.push({role:'user',content:normalize(text)});
  return {messages,tools,board};
}
module.exports={buildCommandPrompt};
