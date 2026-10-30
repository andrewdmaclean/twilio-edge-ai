const schema = require('../../scripts/fixtures/game-tools.json');
exports.tools = game => schema[game === 'machine' ? 'machine' : 'tanks'];
exports.system = schema.system;
