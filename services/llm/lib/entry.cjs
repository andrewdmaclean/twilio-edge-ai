// Bundle entry for the twilio-llm Service (bundled to functions/llm.private.js by runtime/twilio/bundle.cjs).
// One model per container, the live setup's (lib/models.cjs), in llama-server. Slot `main` holds the live setup's prompt
// (warmed in chunks); slot `api` holds API callers' own prompts, so they never push the live setup out of the cache.
const fs = require('node:fs');
const { createEngine } = require('../../../runtime/twilio/engine.cjs');
const { createSync, syncToken } = require('../../../runtime/twilio/sync.cjs');
const { createApp, sameSecret } = require('./app.cjs');
const { PRESETS, LIMITS } = require('./llm.cjs');

const engine = createEngine({ slots: ['main', 'api'], adapters: [], contextPerSlot: 1024 });
// The models this Service has: the manifest (a private asset) lists each one's pieces.
let manifest = null;
const available = () => Object.keys((manifest ??= JSON.parse(fs.readFileSync(Runtime.getAssets()['/manifest.json'].path, 'utf8'))).models || {});
let app = null;
// The app for this container, using the Function's own credentials for Sync.
function appFor(context) {
  app ??= createApp({ server: engine, available, sync: createSync({ accountSid: context.ACCOUNT_SID, authToken: context.AUTH_TOKEN, serviceSid: context.SYNC_SERVICE_SID }) });
  return app;
}
// Where the loader finds this Service's protected assets (Runtime is the Twilio Functions global).
const envFor = context => ({ domain: context.DOMAIN_NAME, authToken: context.AUTH_TOKEN, loaderPath: Runtime.getFunctions()['loader'].path, manifestPath: Runtime.getAssets()['/manifest.json'].path });
// The playground key unlocks editing the setup and viewing turn logs; the API token unlocks /v1.
const playgroundAllowed = (context, event) => sameSecret(event.key || event.request?.headers?.['x-playground-key'], context.PLAYGROUND_KEY);
const apiAllowed = (context, event) => { const h = event.request?.headers?.authorization || ''; return sameSecret(h.replace(/^Bearer\s+/i, ''), context.API_TOKEN); };
// A random id for one phone call, so its turns can be grouped without storing anything about the caller.
const newConvo = () => Math.random().toString(36).slice(2, 10);
// How a call listens: speech, Twilio's speech model for phone audio (enhanced), stop when the caller pauses.
const gatherOptions = c => ({ input: 'speech', action: `/voice-turn?c=${c}`, method: 'POST', speechTimeout: 'auto', speechModel: 'phone_call', enhanced: true, timeout: 15, language: 'en-US' });
// Said the moment the caller stops talking, so they know they were heard before the model answers.
const FILLERS = ['One sec.', 'Hmm, one moment.', 'Got it, thinking.'];
const filler = () => FILLERS[Math.floor(Math.random() * FILLERS.length)];
function json(body, status = 200, headers = {}) {
  const res = new Twilio.Response();
  res.setStatusCode(status);
  res.appendHeader('Content-Type', 'application/json');
  for (const [k, v] of Object.entries(headers)) res.appendHeader(k, v);
  res.setBody(body);
  return res;
}
module.exports = { appFor, envFor, playgroundAllowed, apiAllowed, newConvo, gatherOptions, filler, json, syncToken, PRESETS, LIMITS };
