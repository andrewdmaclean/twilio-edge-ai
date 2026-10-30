// Reserved before v3 training. Never add these exact utterances to training or use them for tuning this run.
module.exports=function blindRows(){
  const {row,machine}=require('../gen-game-training-v3.cjs');
  const {previews}=require('../../assets/ui/state');
  const rows=[],tank=structuredClone(previews.tanks),board=machine(13);
  board.bin.push('candle','balloon','scissors');
  const add=(state,text,name,args={})=>rows.push(row('blind-v3:'+rows.length,state,text,{name,arguments:args},'blind'));
  for(const [text,angle,power]of [
    ['Send a shell at 27 degrees with power 63.',27,63],['My shot should be angle 81 and power 22.',81,22],
    ['Cannon settings: 16 degrees, 58 power. Shoot.',16,58],['Fire it with power 96, using angle 33.',33,96],
    ['At an angle of 52, shoot with 41 power.',52,41],['Power should be 68 and the angle should be 24. Fire.',24,68],
    ['Make the shot angle zero and power fifty.',0,50],['Shoot at ninety degrees and one hundred power.',90,100],
    ['Please launch using 11 for angle and 37 for power.',11,37],['Set power to 8 and fire at angle 76.',76,8],
  ])add(tank,text,'fire',{angle,power});
  for(const [text,direction,distance]of [
    ['Roll my tank 19 pixels leftward.','left',19],['Advance to the right by 34 pixels.','right',34],
    ['Drive my vehicle left, 47 pixels.','left',47],['Take the tank 12 pixels right.','right',12],
    ['Shift my tank toward the left for 28 pixels.','left',28],['Put my tank 56 pixels farther right.','right',56],
    ['Move rightward by seventy two pixels.','right',72],['The tank needs to move left by 5.','left',5],
  ])add(tank,text,'move',{direction,distance});
  for(const text of ['Return both tanks to the start for a new game.','I want a clean slate for this tank duel.','Can we reset and battle again?','This round is over; start the next one.','Let me play this match from scratch.','Give both tanks full health and restart the match.','Set up the next match for us.','We should begin the battle anew.'])add(tank,text,'new_match');
  for(const text of ['Is power 64 likely to be enough?','What angle did TWILL just use?','How many shots have missed so far?','Could you describe how the wind changes shots?','I might move right later, but hold still now.','Please cancel my plan to fire.','No more moves until I say so.','Thanks, I understand the controls now.','Would a steeper shot travel farther?','I am considering a new match, but do not restart.'])add(tank,text,'not_a_command');
  for(const [text,name,args]of [
    ['Aim the next shot at 38 degrees.','fire',{angle:38,power:null}],['Use 86 power when you shoot.','fire',{angle:null,power:86}],
    ['Let the cannon fire now.','fire',{angle:null,power:null}],['Please shoot at an angle of 7.','fire',{angle:7,power:null}],
    ['Give the shot power 43.','fire',{angle:null,power:43}],['Drive toward the right edge.','move',{direction:'right',distance:null}],
    ['Move 26 pixels, please.','move',{direction:null,distance:26}],['Drive somewhere else.','move',{direction:null,distance:null}],
    ['Shoot at angle 103 with power 59.','fire',{angle:103,power:59}],['Move my tank 140 pixels right.','move',{direction:'right',distance:140}],
  ])add(tank,text,name,args);
  for(const text of ['I want to use one of the tank actions.','Can you help me perform a game action?','Let my tank do something this turn.','I need to make a move in this match; help me choose an action.'])add(tank,text,'ask_player',{question:'Fire, move, or start a new match?'});
  for(const [text,part,relation,anchor]of [
    ['Bring the fan to a spot above the bucket.','fan','above','bucket'],['Relocate our fan underneath the ramp.','fan','below','ramp'],
    ['Put that fan on the left side of the bucket.','fan','left of','bucket'],['Position the fan on the right side of the ball.','fan','right of','ball'],
    ['Install a candle under the ball.','candle','below','ball'],['Set a balloon over the ramp.','balloon','above','ramp'],
    ['Place some scissors right beside the bucket, on its right.','scissors','right of','bucket'],['Add the trampoline underneath the bucket.','trampoline','below','bucket'],
    ['Put another ramp to the left of the ball.','ramp','left of','ball'],['Move the fan so it sits directly over the bucket.','fan','above','bucket'],
  ])add(board,text,'place',{part,relation,anchor});
  for(const [text,direction,distance]of [
    ['Shift our fan upward 3 cells.','up',3],['Slide that fan down by 4 grid cells.','down',4],
    ['Move the placed fan horizontally left 2 cells.','left',2],['Take the fan 5 cells rightward.','right',5],
    ['Nudge that fan toward the bottom.','down',null],['Give the fan a small push to the right.','right',null],
    ['Bring the fan up a little.','up',null],['Move the fan six cells to the left.','left',6],
    ['Slide the fan downward one grid square.','down',1],['Nudge it right on the grid.','right',null],
  ])add(board,text,'adjust',{part:'fan',direction,distance});
  for(const text of ['Show me this contraption running.','Give this mechanism a test now.','Let the machine perform its chain reaction.','I am ready; run this setup.','Can we activate the machine now?','Please begin simulating the contraption.'])add(board,text,'run');
  for(const text of ['Lift that placed fan back into the inventory.','Take our fan out of this setup.','Please get rid of the fan on the board.','Return that fan to my available pieces.','Remove the fan we just placed.','Undo the fan placement by removing it.'])add(board,text,'remove',{part:'fan'});
  for(const text of ['Would running this solve the puzzle?','Can you describe what the fan will do?','I am still deciding where this ramp belongs.','Do not activate anything yet.','Please leave our fan exactly where it is.','Explain the meaning of the bucket goal.','What would happen with a balloon above the fan?','Is there a reason to move the fan upward?','That contraption looks interesting.','Wait before you take away the fan.'])add(board,text,'not_a_command');
  for(const [text,name,args]of [
    ['Shift the placed fan somewhere else.','adjust',{part:'fan',direction:null,distance:null}],
    ['Move a piece down 2 cells.','adjust',{part:null,direction:'down',distance:2}],
    ['Install the candle somewhere.','place',{part:'candle',relation:null,anchor:null}],
    ['Add a piece above the ramp.','place',{part:null,relation:'above',anchor:'ramp'}],
    ['Position the trampoline below an object.','place',{part:'trampoline',relation:'below',anchor:null}],
    ['Take a part back into inventory.','remove',{part:null}],
    ['Move the fan down 9 grid cells.','adjust',{part:'fan',direction:'down',distance:9}],
    ['Put something somewhere on the board.','place',{part:null,relation:null,anchor:null}],
  ])add(board,text,name,args);
  if(rows.length!==100)throw Error('Blind set must contain exactly 100 rows, got '+rows.length);
  return rows;
};
