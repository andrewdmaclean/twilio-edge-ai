// Incoming call (Twilio-signed webhook): greet with the live setup's greeting and listen. A cold model warms up
// first (/voice-warm), so the caller never talks to a model that is not ready.
const llm = require(Runtime.getFunctions()['llm'].path);
exports.handler = async (context, event, callback) => {
  const twiml = new Twilio.twiml.VoiceResponse(), app = llm.appFor(context), c = event.c || llm.newConvo();
  try {
    if (!(await app.ready())) {
      twiml.say('Warming up the A I. This takes about half a minute.');
      twiml.redirect({ method: 'POST' }, `/voice-warm?c=${c}&n=0`);
      return callback(null, twiml);
    }
    const setup = await app.getSetup();
    const gather = twiml.gather(llm.gatherOptions(c));
    gather.say(event.again ? 'Go ahead, I am listening.' : setup.greeting);
    twiml.say('I did not hear anything. Goodbye!');
    twiml.hangup();
  } catch (error) { console.error(error); twiml.say('Sorry, something went wrong. Please call again.'); twiml.hangup(); }
  return callback(null, twiml);
};
