// Grammar-guided decoding where code types the forced text. The game grammars are fixed text plus choices; the
// model only spends a forward pass where it actually chooses (a tool, a number, a word of TWILL's line, a part).
// Forced text joins the prompt and is processed in a batch, which is far cheaper per token on a slow CPU.
// Each choice uses the server's top candidates, filtered to tokens the grammar allows: greedy at temperature 0,
// otherwise sampled with llama.cpp's default top_k/top_p/min_p chain and a seeded RNG.
const { seededRandom } = require('./seeded-random.cjs');

// --- GBNF subset: literals, [classes], ( | ), rule refs, *, +, ?, {m,n} ---------------------------------------
function parseGbnf(text) {
  const rules = {};
  let src = '', i = 0;
  const ws = () => { while (i < src.length && /[ \t]/.test(src[i])) i++; };
  const esc = () => { const c = src[++i]; i++; return c === 'n' ? '\n' : c === 't' ? '\t' : c === 'r' ? '\r' : c; };
  function atom() {
    ws();
    const c = src[i];
    let node;
    if (c === '"') { i++; let s = ''; while (src[i] !== '"') s += src[i] === '\\' ? esc() : src[i++]; i++; node = { t: 'lit', s }; }
    else if (c === '[') {
      i++; const neg = src[i] === '^'; if (neg) i++;
      const ranges = [];
      while (src[i] !== ']') { const a = src[i] === '\\' ? esc() : src[i++]; let b = a; if (src[i] === '-' && src[i + 1] !== ']') { i++; b = src[i] === '\\' ? esc() : src[i++]; } ranges.push([a, b]); }
      i++; node = { t: 'cls', ranges, neg };
    } else if (c === '(') { i++; node = alt(); ws(); i++; }
    else { const m = /^[a-zA-Z0-9_-]+/.exec(src.slice(i)); if (!m) throw new Error('GBNF parse error at ' + src.slice(i, i + 20)); i += m[0].length; node = { t: 'ref', name: m[0] }; }
    for (;;) {
      const q = src[i];
      if (q === '*') { i++; node = { t: 'rep', node, min: 0, max: Infinity }; }
      else if (q === '+') { i++; node = { t: 'rep', node, min: 1, max: Infinity }; }
      else if (q === '?') { i++; node = { t: 'rep', node, min: 0, max: 1 }; }
      else if (q === '{') { const m = /^\{(\d+)(,(\d*))?\}/.exec(src.slice(i)); i += m[0].length; node = { t: 'rep', node, min: +m[1], max: m[2] ? (m[3] ? +m[3] : Infinity) : +m[1] }; }
      else return node;
    }
  }
  function seq() { const items = []; for (;;) { ws(); if (i >= src.length || src[i] === '|' || src[i] === ')') return { t: 'seq', items }; items.push(atom()); } }
  function alt() { const opts = [seq()]; for (;;) { ws(); if (src[i] !== '|') return opts.length === 1 ? opts[0] : { t: 'alt', opts }; i++; opts.push(seq()); } }
  for (const line of text.split('\n')) {
    const m = /^\s*([a-zA-Z0-9_-]+)\s*::=\s*(.*)$/.exec(line);
    if (!m) { if (line.trim()) throw new Error('GBNF line not understood: ' + line); continue; }
    src = m[2]; i = 0; rules[m[1]] = alt();
  }
  if (!rules.root) throw new Error('GBNF needs a root rule');
  return rules;
}

// A state is a set of stacks (linked lists of pending nodes), as in llama.cpp's grammar engine.
const push = (node, rest) => ({ node, rest });
function expand(rules, stack, out, depth = 0) {
  if (depth > 200) throw new Error('GBNF expansion too deep');
  if (!stack) { out.push(null); return; }
  const { node, rest } = stack;
  switch (node.t) {
    case 'lit': if (!node.s) expand(rules, rest, out, depth + 1); else out.push(stack); return;
    case 'cls': out.push(stack); return;
    case 'seq': { let s = rest; for (let k = node.items.length - 1; k >= 0; k--) s = push(node.items[k], s); expand(rules, s, out, depth + 1); return; }
    case 'alt': for (const o of node.opts) expand(rules, push(o, rest), out, depth + 1); return;
    case 'ref': expand(rules, push(rules[node.name], rest), out, depth + 1); return;
    case 'rep': {
      if (node.min > 0) expand(rules, push(node.node, push({ ...node, min: node.min - 1, max: node.max - 1 }, rest)), out, depth + 1);
      else { expand(rules, rest, out, depth + 1); if (node.max > 0) expand(rules, push(node.node, push({ ...node, max: node.max - 1 }, rest)), out, depth + 1); }
      return;
    }
  }
}
const heads = (rules, stacks) => { const out = []; for (const s of stacks) expand(rules, s, out); return out; };
const accepts = (node, ch) => node.t === 'lit' ? node.s[0] === ch : node.ranges.some(([a, b]) => ch >= a && ch <= b) !== node.neg;
function step(rules, stacks, ch) {
  const next = [];
  for (const s of heads(rules, stacks)) if (s && accepts(s.node, ch)) next.push(s.node.t === 'lit' ? push({ t: 'lit', s: s.node.s.slice(1) }, s.rest) : s.rest);
  return next;
}
function advance(rules, stacks, text) { for (const ch of text) { stacks = step(rules, stacks, ch); if (!stacks.length) return stacks; } return stacks; }
const complete = (rules, stacks) => heads(rules, stacks).includes(null);
// The longest text every continuation must start with; stops where the model has a real choice (or may stop).
function forced(rules, stacks) {
  let text = '';
  for (;;) {
    const h = heads(rules, stacks);
    if (!h.length || h.includes(null)) return text;
    const chars = new Set();
    for (const s of h) {
      if (s.node.t === 'lit') chars.add(s.node.s[0]);
      else if (!s.node.neg && s.node.ranges.length === 1 && s.node.ranges[0][0] === s.node.ranges[0][1]) chars.add(s.node.ranges[0][0]);
      else return text;
      if (chars.size > 1) return text;
    }
    const [ch] = chars; text += ch; stacks = step(rules, stacks, ch);
  }
}

// llama.cpp's default chain: top_k 40, top_p 0.95, min_p 0.05, then temperature, then a random draw.
function sampleChain(cands, temperature, rand) {
  const sorted = [...cands].sort((a, b) => b.logprob - a.logprob);
  if (!temperature) return sorted[0];
  let ps = sorted.slice(0, 40).map(c => Math.exp(c.logprob)), sum = ps.reduce((a, b) => a + b, 0);
  ps = ps.map(p => p / sum);
  let keep = 0, acc = 0; while (keep < ps.length && acc < 0.95) acc += ps[keep++];
  ps = ps.slice(0, Math.max(1, keep)); ps = ps.filter(p => p >= 0.05 * ps[0]);
  const w = ps.map(p => Math.pow(p, 1 / temperature)), total = w.reduce((a, b) => a + b, 0);
  let r = rand() * total;
  for (let k = 0; k < w.length; k++) { r -= w[k]; if (r <= 0) return sorted[k]; }
  return sorted[w.length - 1];
}
// Like llama.cpp's sampler (grammar not first): draw from the model's own distribution; only if that token breaks
// the grammar, draw again from the grammar-allowed tokens. Filtering first changes the odds at sampled positions.
function choose(all, valid, temperature, rand) {
  if (!temperature) return sampleChain(valid, 0, rand);
  const pick = sampleChain(all, temperature, rand);
  return valid.includes(pick) ? pick : sampleChain(valid, temperature, rand);
}

// post(route, body) talks to llama-server. Returns the completion text plus pass counts for timing.
// With a deadline (epoch ms) it may stop early and return { done: false, resume }; passing that `resume` back
// continues exactly where it stopped (same tokens, same random draws), e.g. in the next Function call.
async function guidedComplete(post, { prompt, grammar, nPredict = 160, temperature = 0, seed = 350, extra = {}, nProbs = 64, deadline = Infinity, resume = null, now = Date.now }) {
  const rules = parseGbnf(grammar), random = seededRandom(seed);
  let draws = 0;
  const rand = () => { draws++; return random(); };
  let stacks = [push(rules.root, null)], text = '', passes = 0, forcedChars = 0, hold = false;
  const ids = (await post('/tokenize', { content: prompt, add_special: false, parse_special: true })).tokens, promptLength = ids.length;
  if (resume) {
    ids.push(...resume.ids); text = resume.text; passes = resume.passes; forcedChars = resume.forcedChars; hold = resume.hold;
    for (let k = 0; k < resume.draws; k++) rand();
    stacks = advance(rules, stacks, text);
    if (!stacks.length) throw new Error('Resume text does not fit the grammar.');
  }
  const timings = { promptMs: 0, promptN: 0 };
  for (;;) {
    if (now() > deadline) return { done: false, text, passes, forcedChars, promptTokens: promptLength, ...timings, resume: { text, ids: ids.slice(promptLength), passes, forcedChars, hold, draws } };
    // Type the forced text, except its last token when a choice follows: the model writes that one itself, so it
    // can merge it with what comes next (" null", " 42") exactly as in normal generation.
    const f = hold ? '' : forced(rules, stacks);
    hold = false;
    if (f) {
      const after = advance(rules, stacks, f), done = complete(rules, after) && heads(rules, after).every(x => x === null);
      const toks = (await post('/tokenize', { content: f, add_special: false, with_pieces: true })).tokens;
      const keep = done ? toks : toks.slice(0, -1), typed = keep.map(t => t.piece).join('');
      if (typed && f.startsWith(typed)) { ids.push(...keep.map(t => t.id)); text += typed; forcedChars += typed.length; stacks = advance(rules, stacks, typed); }
      if (done && typed === f) break; // the rest of the output was forced
      hold = true;
      if (typed !== f) continue; // the model now writes the held-back token
    }
    if (complete(rules, stacks) && heads(rules, stacks).every(s => s === null)) break; // nothing left to choose
    if (passes >= nPredict) break;
    let r = await post('/completion', { prompt: ids, n_predict: 1, n_probs: nProbs, temperature: 0, cache_prompt: true, ...extra });
    timings.promptMs += r.timings?.prompt_ms ?? 0; timings.promptN += r.timings?.prompt_n ?? 0; passes++;
    // The end-of-text token is reported with empty text (or as <|...|>); it is allowed only where the grammar is complete.
    const isEnd = c => c.token === '' || /^<\|.*\|>$/.test(c.token);
    const ok = c => isEnd(c) ? complete(rules, stacks) : advance(rules, stacks, c.token).length > 0;
    let all = r.completion_probabilities?.[0]?.top_logprobs || [], cands = all.filter(ok);
    if (!cands.length) { // rare: the allowed token is outside the top candidates; look wider once
      r = await post('/completion', { prompt: ids, n_predict: 1, n_probs: 2000, temperature: 0, cache_prompt: true, ...extra });
      all = r.completion_probabilities?.[0]?.top_logprobs || []; cands = all.filter(ok);
      if (!cands.length) throw new Error('No grammar-valid token among the model\'s candidates.');
    }
    const pick = choose(all, cands, temperature, rand);
    if (isEnd(pick)) break; // end of output
    ids.push(pick.id); text += pick.token; stacks = advance(rules, stacks, pick.token);
  }
  return { done: true, text, passes, forcedChars, promptTokens: promptLength, ...timings };
}
module.exports = { parseGbnf, advance, complete, forced, guidedComplete, choose };
