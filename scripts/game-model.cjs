// The command LoRA never changes TWILL's behavior/dialogue weights. TWILL may load its own adapter (TWILL_LORA).
const opponentOptionsLora=options=>options.opponent?.loraPath??process.env.TWILL_LORA??null;
const {createModel}=require('./preview-model.cjs');
const {designPuzzle}=require('./puzzle-designer.cjs');
// The puzzle designer gets its own server (DESIGNER_LORA), started only when a player first solves a level.
const designerOptionsLora=options=>options.designer?.loraPath??process.env.DESIGNER_LORA??null;
function createGameModel(options={}){
  const factory=options.factory||createModel,commandOptions=options.commands||{};
  const commands=factory(commandOptions);
  const hasAdapter=Boolean(commandOptions.loraPath??process.env.PREVIEW_LORA);
  const twillLora=opponentOptionsLora(options);
  const separate=hasAdapter||Boolean(twillLora)||Boolean(options.opponent)||Boolean(process.env.TWILL_URL)||Boolean(process.env.TWILL_MODEL);
  const opponentOptions=options.opponent||{};
  const opponent=separate?factory({...commandOptions,...opponentOptions,
    modelPath:opponentOptions.modelPath??process.env.TWILL_MODEL??commandOptions.modelPath,
    url:opponentOptions.url??process.env.TWILL_URL??commandOptions.url,
    externalMetadata:opponentOptions.externalMetadata??(process.env.TWILL_EXTERNAL_METADATA?JSON.parse(process.env.TWILL_EXTERNAL_METADATA):null),
    loraPath:twillLora||false,promptVersion:'legacy',logPath:opponentOptions.logPath||'hf/preview-twill-runtime.log',
  }):commands;
  const designerLora=designerOptionsLora(options);
  let designer=null;
  const designerModel=()=>designer??=(designerLora||hasAdapter)?factory({...commandOptions,...(options.designer||{}),loraPath:designerLora||false,
    promptVersion:'legacy',logPath:options.designer?.logPath||'hf/preview-designer-runtime.log'}):commands;
  return {
    name:commands.name,
    get metadata(){return {...commands.metadata,adapterScope:'player-commands',
      opponent:{name:'TWILL',route:separate?'separate-model':'shared-base',...opponent.metadata},
      designer:designer?{route:designer===commands?'shared-base':'separate-model',...designer.metadata}:{status:'not started',adapter:{status:designerLora?'configured':'none',path:designerLora}}};},
    infer(...args){return commands.infer(...args);},
    opponent(state){return opponent.opponent(state);},
    designPuzzle(level,request={}){return designPuzzle(designerModel(),level,{attempts:options.designer?.attempts??Number(process.env.DESIGNER_ATTEMPTS||3),...request});},
    close(){commands.close();if(opponent!==commands)opponent.close();if(designer&&designer!==commands)designer.close();},
  };
}
module.exports={createGameModel};
