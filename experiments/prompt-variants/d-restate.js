// D. Restate first: B's prompt, but the grammar makes the call start with "heard" - the key words of the
// message, copied before the tool is chosen - a small "think before acting" step.
const { toolCallGrammar } = require('../../games/shared/grammars.js');
const { TOOLS, SYSTEM: B_SYSTEM } = require('./b-cues.js');

const SYSTEM = Object.fromEntries(Object.entries(B_SYSTEM).map(([task, text]) => [task,
  `${text} First write "heard": the key words and numbers of the message in lowercase, then the tool.`]));

const heard = (message) => message.toLowerCase().replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim().slice(0, 40) || 'nothing';
const json = (x) => JSON.stringify(x).replace(/":/g, '": ').replace(/,"/g, ', "');
const render = (call, message) => `<tool_call>\n{"heard": ${JSON.stringify(heard(message))}, ${json(call).slice(1)}\n</tool_call>`;

module.exports = { TOOLS, SYSTEM, passTools: true, render, grammar: (task) => toolCallGrammar(TOOLS[task], { restate: true }) };
