// Heuristic checks that TWILL's line agrees with the action it took. Flags are for review, not proof of quality.
const MOVE_WORDS = /\b(roll|rolling|slid|sliding|scoot|scooting|moving|move|dodge|dodging|backing|retreat|breathing room|out of here)\b/i;
const SHOT_WORDS = /\b(power|shot|aim|angle|cannon|oomph|range)\b/i;
const MORE = /\b(more power|adding power|power up|more oomph|farther|further|pushing)\b/i;
const LESS = /\b(less|softer|easing|ease|dialing back|power down|shorter|pulling)\b/i;
const DONE = /\b(you are now|you've moved|you have moved|i have moved|i moved|i am now|moved to)\b/i;
const HIT_CLAIM = /\b(i (hit|won)|you (lost|lose)|direct hit|got you|victory|bullseye)\b/i;
function previousShotHere(observation) {
  const shot = observation.lastShot;
  return shot && shot.shooterX === observation.yourX && shot.targetX === observation.targetX ? shot : null;
}
function replyProblems(plan, observation) {
  const reply = typeof plan?.reply === 'string' ? plan.reply : '', problems = [];
  if (!reply) return ['missing'];
  if (DONE.test(reply)) problems.push('claims-completed-move');
  if (HIT_CLAIM.test(reply)) problems.push('claims-outcome');
  if (plan.name === 'move') {
    const other = plan.arguments.direction === 'left' ? 'right' : 'left';
    if (new RegExp(`\\b${other}\\b`, 'i').test(reply) && !new RegExp(`\\b${plan.arguments.direction}\\b`, 'i').test(reply)) problems.push('wrong-direction');
    if (SHOT_WORDS.test(reply) && !MOVE_WORDS.test(reply)) problems.push('talks-shot-while-moving');
  } else if (plan.name === 'fire') {
    if (MOVE_WORDS.test(reply)) problems.push('talks-move-while-firing');
    const before = previousShotHere(observation);
    if (before && before.angle === plan.arguments.angle) {
      if (plan.arguments.power > before.power && LESS.test(reply)) problems.push('says-less-gives-more');
      if (plan.arguments.power < before.power && MORE.test(reply)) problems.push('says-more-gives-less');
    }
  }
  return problems;
}
module.exports = { replyProblems };
