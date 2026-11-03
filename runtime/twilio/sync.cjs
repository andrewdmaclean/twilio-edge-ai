// Minimal Twilio Sync REST client (fetch + basic auth, no dependencies) and a Sync access-token signer for browsers.
const crypto = require('node:crypto');
function createSync({ accountSid, authToken, serviceSid, fetchImpl = fetch }) {
  const base = `https://sync.twilio.com/v1/Services/${serviceSid}`;
  const auth = 'Basic ' + Buffer.from(`${accountSid}:${authToken}`).toString('base64');
  async function call(method, path, form, headers = {}) {
    const r = await fetchImpl(base + path, { method, headers: { Authorization: auth, ...(form ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}), ...headers }, body: form ? new URLSearchParams(form) : undefined });
    const body = r.status === 204 ? null : await r.json().catch(() => null);
    return { status: r.status, body };
  }
  return {
    // null only when the document does not exist; any other failure throws, so a hiccup is never mistaken for "empty".
    async getDoc(name) {
      const r = await call('GET', `/Documents/${name}`);
      if (r.status === 404) return null;
      if (r.status !== 200) throw new Error(`Sync document ${name}: ${r.status}`);
      return { data: r.body.data, revision: r.body.revision };
    },
    // Create or replace. With ifMatch, fails (returns false) if someone else changed the document first.
    async setDoc(name, data, ifMatch) {
      const r = await call('POST', `/Documents/${name}`, { Data: JSON.stringify(data) }, ifMatch ? { 'If-Match': ifMatch } : {});
      if (r.status === 404 && !ifMatch) { const c = await call('POST', '/Documents', { UniqueName: name, Data: JSON.stringify(data) }); return c.status < 300 ? c.body.revision : false; }
      return r.status < 300 ? r.body.revision : false;
    },
    async addItem(list, data, ttl = 3600) {
      let r = await call('POST', `/Lists/${list}/Items`, { Data: JSON.stringify(data), Ttl: String(ttl) });
      if (r.status === 404) { await call('POST', '/Lists', { UniqueName: list }); r = await call('POST', `/Lists/${list}/Items`, { Data: JSON.stringify(data), Ttl: String(ttl) }); }
      if (r.status >= 300) throw new Error(`Sync list ${list}: ${r.status} ${JSON.stringify(r.body).slice(0, 200)}`);
      return r.body.index;
    },
  };
}
// Twilio Access Token (JWT, HS256) with a Sync grant, signed with an API key secret.
function syncToken({ accountSid, apiKey, apiSecret, serviceSid, identity, ttl = 3600, now = Date.now }) {
  const b64 = v => Buffer.from(JSON.stringify(v)).toString('base64url'), t = Math.floor(now() / 1000);
  const head = b64({ typ: 'JWT', alg: 'HS256', cty: 'twilio-fpa;v=1' });
  const body = b64({ jti: `${apiKey}-${t}`, iss: apiKey, sub: accountSid, iat: t, nbf: t, exp: t + ttl, grants: { identity, data_sync: { service_sid: serviceSid } } });
  return `${head}.${body}.${crypto.createHmac('sha256', apiSecret).update(`${head}.${body}`).digest('base64url')}`;
}
module.exports = { createSync, syncToken };
