// Do several decision models answer better together? Averages each option's probability across models (yes/no:
// the average probability of yes), using the saved results-*.json, so nothing is re-run. Also a vote with Granite's
// answers from system-prompt-bench (Granite has no probabilities; ties go to the first model).
// Usage: node ensemble.cjs
const fs = require('node:fs'), path = require('node:path');
const { QUESTIONS } = require('./questions.cjs');
const load = n => JSON.parse(fs.readFileSync(path.join(__dirname, `results-${n}.json`), 'utf8')).rows;
const MODELS = { lq4: 'Laya-Q4_0', lmul: 'Laya-Multilingual-Q8_0', julia: 'Julia-1-Q8_0' };
const runs = Object.fromEntries(Object.entries(MODELS).map(([k, n]) => [k, load(n)]));
const granite = JSON.parse(fs.readFileSync(path.join(__dirname, '../system-prompt-bench/results.json'), 'utf8')).rows.filter(r => r.mode === 'enforced-json');
const norm = v => (typeof v === 'string' ? v.trim().toLowerCase() : v);
const key = r => `${r.task}|${r.input}`;

function average(members, style) {
  const base = runs[members[0]].filter(r => r.style === style);
  const others = members.slice(1).map(m => new Map(runs[m].filter(r => r.style === style).map(r => [key(r), r])));
  return base.map(r => {
    const all = [r, ...others.map(o => o.get(key(r)))], out = {};
    for (const k of Object.keys(r.detail)) {
      const ds = all.map(x => x.detail[k]);
      if (typeof ds[0] === 'number') out[k] = ds.reduce((a, b) => a + b, 0) / ds.length >= 0.5;
      else { const opts = Object.keys(ds[0]); out[k] = opts.reduce((best, o) => (ds.reduce((a, d) => a + d[o], 0) > ds.reduce((a, d) => a + d[best], 0) ? o : best), opts[0]); }
    }
    return { task: r.task, gold: r.gold, out };
  });
}
function vote(members, style) { // decision models' answers plus Granite's; most votes wins, ties to the first
  const g = new Map(granite.map(r => [key(r), r]));
  const ms = members.map(m => new Map(runs[m].filter(r => r.style === style).map(r => [key(r), r])));
  return runs[members[0]].filter(r => r.style === style).map(r => {
    const answers = [...ms.map(m => m.get(key(r)).out), g.get(key(r)).out || {}], out = {};
    for (const k of Object.keys(r.gold)) {
      const counts = new Map(); answers.forEach(a => counts.set(norm(a[k]), (counts.get(norm(a[k])) || 0) + 1));
      out[k] = [...counts].reduce((best, c) => (c[1] > best[1] ? c : best), [norm(answers[0][k]), counts.get(norm(answers[0][k]))])[0];
    }
    return { task: r.task, gold: r.gold, out };
  });
}
const single = (m, style) => runs[m].filter(r => r.style === style);
const score = rows => { let f = 0, t = 0; const per = {};
  for (const r of rows) { const ok = Object.keys(r.gold).filter(k => norm(r.out[k]) === norm(r.gold[k])).length, n = Object.keys(r.gold).length;
    f += ok; t += n; per[r.task] = per[r.task] || [0, 0]; per[r.task][0] += ok; per[r.task][1] += n; }
  return { all: `${f}/${t} (${Math.round(100 * f / t)}%)`, per }; };

const tasks = Object.keys(QUESTIONS);
console.log('labels style'.padEnd(34), 'ALL'.padEnd(14), tasks.map(t => t.slice(0, 9).padEnd(10)).join(''));
const line = (name, rows) => { const s = score(rows); console.log(name.padEnd(34), s.all.padEnd(14), tasks.map(t => `${Math.round(100 * s.per[t][0] / s.per[t][1])}%`.padEnd(10)).join('')); };
line('Granite (enforced JSON)', granite.map(r => ({ task: r.task, gold: Object.fromEntries(Object.keys(QUESTIONS[r.task] || {}).map(k => [k, r.gold[k]])), out: r.out || {} })).filter(r => QUESTIONS[r.task]));
for (const style of ['labels', 'described']) {
  if (style !== 'labels') console.log(`\n${style} style`);
  line('Laya English (Q4_0)', single('lq4', style));
  line('Laya multilingual', single('lmul', style));
  line('Julia-1', single('julia', style));
  line('avg: Laya EN + Laya multi', average(['lq4', 'lmul'], style));
  line('avg: Laya EN + Julia', average(['lq4', 'julia'], style));
  line('avg: all three', average(['lq4', 'lmul', 'julia'], style));
  line('vote: Laya EN + Laya multi + Granite', vote(['lq4', 'lmul'], style));
}
