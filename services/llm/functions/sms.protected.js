// Incoming SMS (Twilio-signed webhook) -> one LLM turn with the live setup -> TwiML <Message>.
// While the model is cold, each request runs one warm-up step and <Redirect>s back here, carrying the message.
const llm = require(Runtime.getFunctions()['llm'].path);
exports.handler = async (context, event, callback) => {
  const twiml = new Twilio.twiml.MessagingResponse(), app = llm.appFor(context);
  const body = String(event.Body ?? event.b ?? '').trim().slice(0, 300), n = Number(event.n || 0);
  const to = event.From || event.f, from = event.To || event.t;
  const reply = text => { twiml.message(to && from ? { to, from } : {}, String(text).slice(0, 320)); return callback(null, twiml); };
  if (!body) return reply('Send me a message and I will answer.');
  try {
    if (!(await app.ready())) {
      if (n >= 12) return reply('The AI is still warming up. Please text again in a minute.');
      await app.warmStep(llm.envFor(context));
      const q = new URLSearchParams({ n: String(n + 1), b: body, f: to || '', t: from || '' });
      twiml.redirect({ method: 'POST' }, '/sms?' + q);
      return callback(null, twiml);
    }
    const r = await app.runTurn({ source: 'sms', input: body });
    return reply(r.status === 'warming' ? 'One moment, the AI is warming up. Please text again shortly.' : r.reply);
  } catch (error) { console.error(error); return reply('Sorry, something went wrong. Please try again.'); }
};
