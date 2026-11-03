// The model's turn for what the caller said (q, passed on by /voice-turn): speak the reply, then listen again.
const llm = require(Runtime.getFunctions()['llm'].path);
exports.handler = async (context, event, callback) => {
  const twiml = new Twilio.twiml.VoiceResponse(), app = llm.appFor(context), c = event.c || llm.newConvo();
  const text = String(event.q || '').trim().slice(0, 300);
  try {
    if (!text) { twiml.redirect({ method: 'POST' }, `/voice?c=${c}&again=1`); return callback(null, twiml); }
    const r = await app.runTurn({ source: 'voice', input: text, convo: c });
    if (r.status === 'warming') {
      // This copy of the Function is not loaded yet: load it, then answer what they said.
      twiml.say('One moment, warming up.');
      twiml.redirect({ method: 'POST' }, `/voice-warm?${new URLSearchParams({ c, n: '0', q: text })}`);
      return callback(null, twiml);
    }
    twiml.gather(llm.gatherOptions(c)).say(r.reply);
    twiml.say('Thanks for calling. Goodbye!');
    twiml.hangup();
  } catch (error) { console.error(error); twiml.say('Sorry, something went wrong. Please call again.'); twiml.hangup(); }
  return callback(null, twiml);
};
