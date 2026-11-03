// What the caller said (SpeechResult): acknowledge it at once ("One sec."), then /voice-answer runs the model. Twilio
// plays these in order, so the caller hears that they were heard before the model's 2-5 s of work.
const llm = require(Runtime.getFunctions()['llm'].path);
exports.handler = (context, event, callback) => {
  const twiml = new Twilio.twiml.VoiceResponse(), c = event.c || llm.newConvo();
  const text = String(event.SpeechResult || '').trim().slice(0, 300);
  if (!text) twiml.redirect({ method: 'POST' }, `/voice?c=${c}&again=1`);
  else { twiml.say(llm.filler()); twiml.redirect({ method: 'POST' }, `/voice-answer?${new URLSearchParams({ c, q: text })}`); }
  return callback(null, twiml);
};
