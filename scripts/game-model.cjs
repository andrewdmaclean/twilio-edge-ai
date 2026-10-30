// The game's one model job: Granite (with the command LoRA) turns what the player said into a game command.
// TWILL is the rule-based bot in games/tanks/twill.js; machine levels come from the verified puzzle generator.
const {createModel}=require('./preview-model.cjs');
const {twill}=require('../games/tanks/twill');
function createGameModel(options={}){
  const commands=(options.factory||createModel)(options.commands||{});
  return {
    name:commands.name,
    get metadata(){return {...commands.metadata,adapterScope:'player-commands',opponent:{name:'TWILL',route:'rule-based'}};},
    infer(...args){return commands.infer(...args);},
    opponent(state){return twill.opponent(state);},
    close(){commands.close();},
  };
}
module.exports={createGameModel};
