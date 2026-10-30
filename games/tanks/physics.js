// Tiny Tanks ballistics, shared by the game (Functions + browser) and the training-data generator, so the
// notebook the opponent learns from describes exactly what the game will do.
//
// Coordinates: x grows to the right, y grows upward, units are pixels. A shot is fired toward the target
// (left or right), `angle` in degrees above horizontal (0-90), `power` 0-100. Wind is in "wind units":
// positive pushes right, negative pushes left.

const GRAVITY = 0.25; // px per tick^2
const SPEED_PER_POWER = 0.16; // px per tick at power 1
const WIND_ACCEL = 0.0025; // px per tick^2 per wind unit
const MAX_TICKS = 2000;

/**
 * Fire a shot from (0, 0) toward a target `dx` pixels away horizontally (negative = left) and `dy` pixels
 * higher (negative = lower). Returns where the shell crosses the target's height on the way down, as a signed
 * miss along the direction of fire: negative = short, positive = long, null if it never comes back down to
 * that height (e.g. too weak to climb a tall hill).
 */
function shoot({ dx, dy, wind, angle, power }) {
  const dir = Math.sign(dx) || 1;
  const rad = (angle * Math.PI) / 180;
  const v = power * SPEED_PER_POWER;
  let x = 0;
  let y = 0;
  let vx = dir * v * Math.cos(rad);
  let vy = v * Math.sin(rad);
  let peaked = false;
  for (let t = 0; t < MAX_TICKS; t++) {
    const px = x;
    const py = y;
    vx += wind * WIND_ACCEL;
    vy -= GRAVITY;
    x += vx;
    y += vy;
    if (vy < 0) peaked = true;
    if (peaked && py >= dy && y < dy) {
      const f = (py - dy) / (py - y); // interpolate the crossing point
      const landX = px + (x - px) * f;
      return Math.round((landX - dx) * dir);
    }
  }
  return null;
}

/** Plain-language result of a miss, as written in the notebook. */
function describeMiss(miss) {
  if (miss === null) return 'fell short of the hill';
  if (Math.abs(miss) <= 6) return 'hit';
  return `landed ${Math.abs(miss)} px ${miss < 0 ? 'short' : 'long'}`;
}

module.exports = { shoot, describeMiss, GRAVITY, SPEED_PER_POWER, WIND_ACCEL };
