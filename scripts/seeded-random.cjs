// Deterministic PRNG (mulberry32, 32-bit integer math) seeded from any string or number.
// Replaces an LCG whose float multiply lost precision and cycled after ~11k values.
const { createHash } = require('node:crypto');
function seededRandom(seed) {
  let a = typeof seed === 'number' ? seed >>> 0 : parseInt(createHash('sha256').update(String(seed)).digest('hex').slice(0, 8), 16);
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
module.exports = { seededRandom };
