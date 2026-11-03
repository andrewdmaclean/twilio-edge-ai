// The temporary benchmark Function (research/twilio-bench): everything is in lib.cjs, bundled to bench-lib.
exports.handler = async (context, event, callback) => callback(null, await require(Runtime.getFunctions()['bench-lib'].path).handle(context, event));
