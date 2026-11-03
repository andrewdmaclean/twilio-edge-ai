// One warm-up step per request while a caller waits (each step fits in one Function call), then back to /voice, or
// straight to /voice-answer when the caller already said something (q) while the model was loading.
const llm = require(Runtime.getFunctions()['llm'].path);
exports.handler = async (context, event, callback) => {
  const twiml = new Twilio.twiml.VoiceResponse(), app = llm.appFor(context), c = event.c || llm.newConvo(), n = Number(event.n || 0);
  const q = String(event.q || '').slice(0, 300), more = q ? { q } : {};
  try {
    const r = await app.warmStep(llm.envFor(context));
    if (r.ready) twiml.redirect({ method: 'POST' }, q ? `/voice-answer?${new URLSearchParams({ c, q })}` : `/voice?c=${c}`);
    else if (n >= 14) { twiml.say('Sorry, the A I is taking too long to start. Please call back in a minute.'); twiml.hangup(); }
    else { twiml.pause({ length: 1 }); twiml.redirect({ method: 'POST' }, `/voice-warm?${new URLSearchParams({ c, n: String(n + 1), ...more })}`); }
  } catch (error) { console.error(error); twiml.say('Sorry, the A I could not start. Please call back in a minute.'); twiml.hangup(); }
  return callback(null, twiml);
};
