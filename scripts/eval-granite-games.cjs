// Scores a GGUF model (optionally + a LoRA adapter GGUF) on the held-out game data from gen-granite-data.cjs,
// through llama-server with the same one-thread/template/greedy setup as Twilio. Context defaults to 2048;
// use --context to match a deployment, and --report to save predictions and server flags.
//   commands - exact match: same tool + arguments, or correctly asks (question) / correctly declines (<no_call>)
//   opponent - valid "Thought/Shot" format, and the shot's miss (games/tanks/physics.js) vs the teacher's shot
//   puzzle   - valid JSON with goal, fixed [{part,x,y}] in range, bin [parts], all parts allowed
// Usage: LLAMA_SERVER=... node scripts/eval-granite-games.cjs [--lora adapter.gguf] [--model m.gguf] [--split test] [--limit N]
const { spawn } = require('child_process');
const fs = require('fs');
const { shoot } = require('../games/tanks/physics.js');

const arg = (name, dflt) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : dflt; };
const SERVER = process.env.LLAMA_SERVER || 'llama-server';
const MODEL = arg('model', 'hf/shortlist/granite-4.0-350m-Q4_K_M.gguf');
const LORA = arg('lora', null);
const SPLIT = arg('split', 'test');
const DATA = arg('data-dir', 'data/granite-games');
const LIMIT = Number(arg('limit', 0));
const TASKS = arg('tasks', null); // e.g. tanks-commands,machine-commands
const REPORT = arg('report', null); // optional JSON with every prediction and run settings
const CONTEXT = Number(arg('context', 2048)); // local default; Twilio experiments used 1024
const CONSTRAIN = process.argv.includes('--constrain'); // llama.cpp grammar / json_schema from games/shared/grammars.js
const SHOTS = Number(arg('shots', 0)); // worked examples from the train split, placed before the question
const PORT = Number(arg('port', 8712));
const BASE = `http://127.0.0.1:${PORT}`;
const PARTS = new Set(require('../games/shared/grammars.js').PARTS);

let rows = fs.readFileSync(`${DATA}/${SPLIT}.jsonl`, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
if (TASKS) rows = rows.filter((r) => TASKS.split(',').includes(r.task));
if (LIMIT) rows = Object.values(rows.reduce((m, r) => ({ ...m, [r.task]: [...(m[r.task] || []), r] }), {})).flatMap((xs) => xs.slice(0, LIMIT));

const { CONSTRAINTS, toolCallGrammar } = require('../games/shared/grammars.js');
const { TOOLS, SYSTEM } = require('../games/shared/tools.js');
const { normalize, check } = require('../games/shared/commands.js');
// --native: commands use Granite's own tool prompt (games/shared/tools.js) and every answer is a tool call;
// ask_player / not_a_command replace the plain question and <no_call> of the short-prompt format.
// --variant NAME: a prompt variant from experiments/prompt-variants/NAME.js (implies --native for commands).
const VARIANT = arg('variant', null);
const V = VARIANT ? require(`../experiments/prompt-variants/${VARIANT}.js`) : { TOOLS, SYSTEM, passTools: true };
const NATIVE = process.argv.includes('--native') || Boolean(VARIANT);
function toNative(out) {
  if (out === '<no_call>') return { name: 'not_a_command', arguments: {} };
  if (out.startsWith('<tool_call>')) return JSON.parse(out.split('\n')[1]);
  return { name: 'ask_player', arguments: { question: out } };
}
const nativeText = (c) => `<tool_call>\n${JSON.stringify(c).replace(/":/g, '": ').replace(/,"/g, ', "')}\n</tool_call>`;

// Few-shot examples: round-robin over the kinds of answer a job has (each tool, ask, <no_call>; notebook length;
// difficulty), so a handful of examples covers every case. Fixed per job, so the prefix is cached on Twilio.
function answerKind(r) {
  const out = r.messages[2].content;
  if (r.task === 'opponent') return `${(r.messages[1].content.match(/Shot \d/g) || []).length}-${/short|hill/.test(out) ? 's' : 'l'}`;
  if (r.task === 'puzzle') return r.messages[1].content.match(/(easy|medium|hard)/)[1];
  return out.startsWith('<tool_call>') ? JSON.parse(out.split('\n')[1]).name : out === '<no_call>' ? 'none' : 'ask';
}
const train = fs.readFileSync(`${DATA}/train.jsonl`, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const examples = {};
const selectedExamples = {};
for (const task of new Set(train.map((r) => r.task))) {
  const byKind = {};
  for (const r of train.filter((x) => x.task === task)) {
    const kind = task.endsWith('commands') && V.exampleKind ? V.exampleKind(r) : answerKind(r);
    (byKind[kind] = byKind[kind] || []).push(r);
  }
  const kinds = Object.values(byKind);
  const picked = [];
  for (let i = 0; picked.length < SHOTS && i < 50; i++) for (const k of kinds) if (k[i] && picked.length < SHOTS) picked.push(k[i]);
  selectedExamples[task] = picked;
  const render = V.render || ((c) => nativeText(c));
  examples[task] = picked.flatMap((r) => (NATIVE && V.TOOLS[task]
    ? [{ role: 'user', content: normalize(r.messages[1].content) }, { role: 'assistant', content: render(toNative(r.messages[2].content), r.messages[1].content) }]
    : r.messages.slice(1)));
}

const post = async (path, body) => {
  const response = await fetch(BASE + path, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body), signal: AbortSignal.timeout(60000) });
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}: ${await response.text()}`);
  const result = await response.json();
  if (result.error) throw new Error(`${path}: ${JSON.stringify(result.error)}`);
  return result;
};

function parseCommand(text) {
  const t = text.trim();
  if (t === '<no_call>') return { kind: 'none' };
  const m = t.match(/^<tool_call>\s*([\s\S]*?)\s*<\/tool_call>$/);
  if (m) {
    try {
      const j = JSON.parse(m[1]);
      if (j.name === 'ask_player') return { kind: 'ask' };
      if (j.name === 'not_a_command') return { kind: 'none' };
      return { kind: 'call', name: j.name, arguments: j.arguments || {} };
    } catch { return { kind: 'bad' }; }
  }
  if (/\?$/.test(t) && !t.includes('<')) return { kind: 'ask' };
  return { kind: 'bad' };
}
function sameCommand(got, want) {
  if (got.kind !== want.kind) return false;
  if (got.kind !== 'call') return true;
  const a = got.arguments;
  const b = want.arguments;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return got.name === want.name && [...keys].every((k) => String(a[k]).toLowerCase() === String(b[k]).toLowerCase());
}
function parseShot(text) {
  const m = text.trim().match(/^Thought: (.+)\nShot: angle (\d+), power (\d+)$/);
  if (!m) return null;
  const angle = Number(m[2]);
  const power = Number(m[3]);
  return angle <= 90 && power <= 100 ? { thought: m[1], angle, power } : null;
}
function situationFrom(user) { // invert the notebook text back into the shot situation
  const m = user.match(/Target: (\d+) px (left|right), (\d+) px (higher|lower)\. Wind: (calm|(\d+) (left|right))/);
  return { dx: (m[2] === 'left' ? -1 : 1) * Number(m[1]), dy: (m[4] === 'lower' ? -1 : 1) * Number(m[3]), wind: m[5] === 'calm' ? 0 : (m[7] === 'left' ? -1 : 1) * Number(m[6]) };
}
function validPuzzle(text) {
  try {
    const p = JSON.parse(text);
    return typeof p.goal === 'string' && Array.isArray(p.fixed) && p.fixed.length >= 2 && Array.isArray(p.bin)
      && p.fixed.every((f) => PARTS.has(f.part) && Number.isInteger(f.x) && f.x >= 0 && f.x <= 20 && Number.isInteger(f.y) && f.y >= 0 && f.y <= 12)
      && p.bin.every((b) => PARTS.has(b));
  } catch { return false; }
}

(async () => {
  const flags = ['-m', MODEL, '--host', '127.0.0.1', '--port', String(PORT), '-ngl', '0', '-t', '1', '-tb', '1', '-c', String(CONTEXT),
    '-b', '128', '-ub', '128', '-np', '1', '--no-warmup', '--jinja', ...(LORA ? ['--lora', LORA] : [])];
  const child = spawn(SERVER, flags, { stdio: 'ignore' });
  let startupError;
  child.on('error', (error) => { startupError = error; });
  try {
    for (let i = 0; ; i++) {
      if (startupError) throw startupError;
      if (child.exitCode !== null || child.signalCode !== null) throw new Error('llama-server exited before becoming ready');
      try { if ((await fetch(`${BASE}/health`)).ok) break; } catch {}
      if (i > 600) throw new Error('server did not start');
      await new Promise((r) => setTimeout(r, 100));
    }
    const score = {};
    const add = (task, key, v = 1) => { score[task] = score[task] || { n: 0 }; score[task][key] = (score[task][key] || 0) + v; };
    const fails = [];
    const records = [];
    for (const r of rows) {
      const native = NATIVE && V.TOOLS[r.task];
      const user = native ? { role: 'user', content: normalize(r.messages[1].content) } : r.messages[1];
      const messages = [native ? { role: 'system', content: V.SYSTEM[r.task] } : r.messages[0], ...examples[r.task], user];
      const { prompt } = await post('/apply-template', { messages, ...(native && V.passTools ? { tools: V.TOOLS[r.task] } : {}) });
      const constraint = native ? { grammar: V.grammar ? V.grammar(r.task) : toolCallGrammar(V.TOOLS[r.task]) } : CONSTRAINTS[r.task];
      const t = Date.now();
      const j = await post('/completion', { prompt, n_predict: r.task === 'puzzle' ? 200 : 64, temperature: 0, cache_prompt: true,
        ...(CONSTRAIN ? constraint : {}) });
      add(r.task, 'promptTokens', j.tokens_evaluated || 0);
      const text = (j.content || '').trim();
      const want = r.messages[2].content;
      const elapsedMs = Date.now() - t;
      add(r.task, 'n');
      add(r.task, 'ms', elapsedMs);
      let ok = false;
      if (r.task.endsWith('commands')) {
        let got = parseCommand(text);
        // Keep extraction accuracy separate: asking for a missing value can mask a wrong tool or lost value.
        const strict = sameCommand(got, parseCommand(want));
        if (strict) add(r.task, 'strict');
        // Native mode: the game's own check turns null / out-of-range values into a question.
        if (native && got.kind === 'call') {
          const c = check({ name: got.name, arguments: got.arguments }, (V.validationTools || V.TOOLS)[r.task]);
          got = c.kind === 'call' ? got : { kind: c.kind };
        }
        let expected = parseCommand(want);
        if (native && expected.kind === 'call') {
          const c = check({ name: expected.name, arguments: expected.arguments }, (V.validationTools || V.TOOLS)[r.task]);
          expected = c.kind === 'call' ? expected : { kind: c.kind };
        }
        ok = sameCommand(got, expected);
      } else if (r.task === 'opponent') {
        const shot = parseShot(text);
        if (shot) {
          add(r.task, 'format');
          const sit = situationFrom(r.messages[1].content);
          const teacher = parseShot(want);
          const missGot = shoot({ ...sit, angle: shot.angle, power: shot.power });
          const missWant = shoot({ ...sit, angle: teacher.angle, power: teacher.power });
          if (missGot !== null && Math.abs(missGot) <= 6) add(r.task, 'hits');
          // "As good as the teacher": lands no farther from the target than the teacher's shot, +15 px slack.
          ok = missGot !== null && (missWant === null || Math.abs(missGot) <= Math.abs(missWant) + 15);
        }
      } else if (r.task === 'puzzle') {
        ok = validPuzzle(text);
      }
      records.push({ task: r.task, input: r.messages[1].content, expected: want, output: text, ok,
        ...(r.task.endsWith('commands') ? { strict: sameCommand(parseCommand(text), parseCommand(want)) } : {}),
        elapsedMs, promptTokens: j.tokens_evaluated, generatedTokens: j.tokens_predicted, timings: j.timings });
      if (ok) add(r.task, 'ok');
      else if (fails.length < 25) fails.push(`[${r.task}] ${JSON.stringify(r.messages[1].content.slice(-90))}\n    want ${JSON.stringify(want.slice(0, 140))}\n    got  ${JSON.stringify(text.slice(0, 140))}`);
    }
    if (REPORT) {
      fs.mkdirSync(require('path').dirname(REPORT), { recursive: true });
      fs.writeFileSync(REPORT, JSON.stringify({ model: MODEL, lora: LORA, data: DATA, split: SPLIT, variant: VARIANT,
        shots: SHOTS, constrain: CONSTRAIN, flags, examples: selectedExamples, score, records }, null, 2) + '\n');
    }
    console.log(fails.length ? `Some misses:\n${fails.join('\n')}\n` : '');
    console.log(`${MODEL.split('/').pop()}${LORA ? ` + ${LORA.split('/').pop()}` : ''} | ${SPLIT} | ${CONSTRAIN ? 'grammar' : 'no grammar'} | ${SHOTS} examples${VARIANT ? ` | variant ${VARIANT}` : NATIVE ? ' | native tools' : ''}`);
    for (const [task, s] of Object.entries(score)) {
      const extra = task === 'opponent' ? ` | right format ${s.format || 0}/${s.n} | direct hits ${s.hits || 0}`
        : task.endsWith('commands') ? ` | exact extraction ${s.strict || 0}/${s.n}` : '';
      console.log(`  ${task.padEnd(17)} ${String(s.ok || 0).padStart(3)}/${s.n} ok${extra} | avg ${Math.round(s.ms / s.n)} ms on the Mac | prompt ~${Math.round(s.promptTokens / s.n)} tok`);
    }
  } finally {
    child.kill();
  }
})().catch((error) => { console.error(error.message); process.exitCode = 1; });
