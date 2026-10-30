// llama.cpp GBNF grammars for Granite's game jobs. With `grammar` set on /completion, every generated token must
// fit these rules, so the model can only produce a valid tool call (exact JSON shape, allowed values), a short
// question, <no_call>, or a well-formed opponent turn. The output format matches data/granite-games.

const PARTS = ['ball', 'ramp', 'bucket', 'balloon', 'fan', 'candle', 'trampoline', 'scissors'];
const RELATIONS = ['above', 'below', 'left of', 'right of'];
const alt = (xs) => xs.map((x) => JSON.stringify(`"${x}"`)).join(' | '); // GBNF literal for a JSON string value

const COMMON = String.raw`
num ::= [0-9] | [1-9] [0-9] | "100"
ask ::= [A-Z] [a-zA-Z0-9 ,']{2,60} "?"
`;

const tanksCommands = String.raw`
root ::= call | ask | "<no_call>"
call ::= "<tool_call>\n" (fire | move | newmatch) "\n</tool_call>"
fire ::= "{\"name\":\"fire\",\"arguments\":{\"angle\":" num ",\"power\":" num "}}"
move ::= "{\"name\":\"move\",\"arguments\":{\"direction\":" ("\"left\"" | "\"right\"") ",\"distance\":" num "}}"
newmatch ::= "{\"name\":\"new_match\",\"arguments\":{}}"
` + COMMON;

const machineCommands = String.raw`
root ::= call | ask | "<no_call>"
call ::= "<tool_call>\n" (place | remove | run) "\n</tool_call>"
place ::= "{\"name\":\"place\",\"arguments\":{\"part\":" part ",\"relation\":" relation ",\"anchor\":" part "}}"
remove ::= "{\"name\":\"remove\",\"arguments\":{\"part\":" part "}}"
run ::= "{\"name\":\"run\",\"arguments\":{}}"
` + `part ::= ${alt(PARTS)}\nrelation ::= ${alt(RELATIONS)}\n` + COMMON;

const opponent = String.raw`
root ::= "Thought: " [^\n]{5,90} "\nShot: angle " num ", power " num
` + COMMON;

// The puzzle shape uses llama.cpp's json_schema support instead of hand-written GBNF.
const puzzleSchema = {
  type: 'object',
  properties: {
    goal: { type: 'string', maxLength: 60 },
    fixed: { type: 'array', minItems: 2, maxItems: 8, items: { type: 'object', properties: {
      part: { enum: PARTS }, x: { type: 'integer', minimum: 0, maximum: 20 }, y: { type: 'integer', minimum: 0, maximum: 12 } },
      required: ['part', 'x', 'y'], additionalProperties: false } },
    bin: { type: 'array', minItems: 1, maxItems: 8, items: { enum: PARTS } },
  },
  required: ['goal', 'fixed', 'bin'],
  additionalProperties: false,
};

// Grammar for "exactly one tool call from this list", in IBM's Granite format (json.dumps spacing):
// <tool_call>\n{"name": "fire", "arguments": {"angle": 42, "power": 83}}\n</tool_call>
// Integers are 0-999 and every value may be null, so the model never has to invent or clip a number;
// games/shared/commands.js then checks ranges and asks for anything missing. Free strings are short lowercase text.
// With { restate: true } the call starts with "heard": the key words of the message, copied before choosing the tool.
function toolCallGrammar(tools, { restate = false } = {}) {
  const lit = (x) => JSON.stringify(x);
  const rules = [];
  const calls = tools.map(({ function: f }, i) => {
    const props = Object.entries(f.parameters.properties || {});
    const args = props.map(([k, v], j) => {
      let value;
      // Any value the player may leave out can be null ("not said"); the game then asks for it.
      if (v.enum) value = `(${v.enum.map((e) => lit(JSON.stringify(e))).join(' | ')} | "null")`;
      else if (v.type === 'integer' || (Array.isArray(v.type) && v.type.includes('integer'))) value = v.minimum < 0 ? '(sint | "null")' : '(int | "null")';
      else if (v.type === 'boolean') value = '("true" | "false" | "null")';
      else if (k === 'question') value = 'question';
      else value = 'text';
      return `${lit(`${j ? ', ' : ''}${JSON.stringify(k)}: `)} ${value}`;
    });
    rules.push(`call${i} ::= ${lit(`${restate ? '' : '{'}"name": ${JSON.stringify(f.name)}, "arguments": {`)} ${args.join(' ')} "}}"`);
    return `call${i}`;
  });
  const head = restate ? '"<tool_call>\\n{\\"heard\\": \\"" [a-z0-9 ]{1,40} "\\", "' : '"<tool_call>\\n"';
  return [`root ::= ${head} (${calls.join(' | ')}) "\\n</tool_call>"`, ...rules,
    'int ::= [0-9] | [1-9] [0-9] | [1-9] [0-9] [0-9]', // any 0-999: the game checks the real range
    'sint ::= "-"? int', // signed changes, e.g. "a bit less power" = -5
    'question ::= "\\"" [A-Z] [a-zA-Z0-9 ,\']{2,60} "?\\""',
    'text ::= "\\"" [a-z] [a-z ]{0,40} "\\""'].join('\n');
}

const CONSTRAINTS = {
  'tanks-commands': { grammar: tanksCommands },
  'machine-commands': { grammar: machineCommands },
  opponent: { grammar: opponent },
  puzzle: { json_schema: puzzleSchema },
};

module.exports = { CONSTRAINTS, PARTS, RELATIONS, toolCallGrammar };
