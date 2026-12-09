/**
 * Development only: a stand-in for Google and Microsoft sign-in, so the flow can be tried without
 * real OAuth keys. Run it, then set OAUTH_DEV_URL=http://localhost:5099 in backend/.env (only for a
 * provider without keys; production ignores it).
 *
 *   npx tsx scripts/oauth-dev-provider.ts
 *
 * /<google|microsoft>/authorize shows a page to pick or type an account; /token checks the PKCE
 * verifier and answers with an id token the way the real providers do (unsigned: the API takes it
 * straight from the token endpoint).
 */
import { createHash, randomBytes } from 'node:crypto';
import express from 'express';

const PORT = Number(process.env.PORT ?? 5099);
const BASE = `http://localhost:${PORT}`;
const MS_CONSUMER_TENANT = '9188040d-6c67-4c5b-b112-36a304b66dad';

type Grant = { clientId: string; redirectUri: string; nonce: string; challenge: string; claims: Record<string, unknown>; at: number };
const grants = new Map<string, Grant>();

const app = express();
app.use(express.urlencoded({ extended: false }));

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const b64url = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');

app.get('/:p/authorize', (req, res) => {
  const p = req.params.p;
  const q = req.query as Record<string, string>;
  if (!['google', 'microsoft'].includes(p) || q.response_type !== 'code' || q.code_challenge_method !== 'S256' || !q.code_challenge || !q.state || !q.redirect_uri) {
    res.status(400).send('Bad request: needs response_type=code, PKCE S256, state and redirect_uri');
    return;
  }
  const hidden = ['client_id', 'redirect_uri', 'state', 'nonce', 'code_challenge']
    .map((k) => `<input type="hidden" name="${k}" value="${esc(q[k] ?? '')}">`)
    .join('');
  const label = p === 'google' ? 'Google' : 'Microsoft';
  res.send(`<!doctype html><meta name="viewport" content="width=device-width"><title>${label} (dev stand-in)</title>
<style>body{font:15px system-ui;background:#f1f3f6;display:grid;place-items:center;min-height:100vh;margin:0}form{background:#fff;padding:28px;border-radius:14px;width:340px;box-shadow:0 4px 24px #0002;display:grid;gap:12px}
label{display:grid;gap:4px;font-size:13px}input[type=text],input[type=email]{padding:9px;border:1px solid #ccc;border-radius:8px;font:inherit}button{padding:10px;border-radius:8px;border:0;font:inherit;cursor:pointer}
.go{background:#1a56db;color:#fff}.no{background:#eee}small{color:#666}</style>
<form method="post" action="/${p}/approve">${hidden}
<h2 style="margin:0">Sign in with ${label}</h2><small>Development stand-in. Nothing here talks to ${label}.</small>
<label>Email<input type="email" name="email" required value="${esc(q.login_hint ?? '')}" placeholder="someone@gmail.com"></label>
<label>Name<input type="text" name="name" value="Dev Tester"></label>
<label style="display:flex;gap:8px;align-items:center"><input type="checkbox" name="verified" checked> ${p === 'google' ? 'Email verified by Google' : 'Personal Microsoft account (email verified)'}</label>
<button class="go" name="go" value="1">Continue</button><button class="no" name="cancel" value="1" formnovalidate>Cancel</button></form>`);
});

app.post('/:p/approve', (req, res) => {
  const p = req.params.p;
  const b = req.body as Record<string, string>;
  const back = new URL(b.redirect_uri);
  back.searchParams.set('state', b.state);
  if (b.cancel) {
    back.searchParams.set('error', 'access_denied');
    res.redirect(302, back.toString());
    return;
  }
  const email = String(b.email ?? '').trim().toLowerCase();
  // The same email always gets the same subject, like a real account
  const sub = createHash('sha256').update(`${p}:${email}`).digest('hex').slice(0, 21);
  const verified = !!b.verified;
  const claims: Record<string, unknown> =
    p === 'google'
      ? { sub, email, email_verified: verified, name: b.name || email.split('@')[0] }
      : { sub, email, name: b.name || email.split('@')[0], tid: verified ? MS_CONSUMER_TENANT : '72f988bf-86f1-41af-91ab-2d7cd011db47', oid: sub };
  const code = randomBytes(24).toString('base64url');
  grants.set(code, { clientId: b.client_id, redirectUri: b.redirect_uri, nonce: b.nonce, challenge: b.code_challenge, claims, at: Date.now() });
  back.searchParams.set('code', code);
  res.redirect(302, back.toString());
});

app.post('/:p/token', (req, res) => {
  const p = req.params.p;
  const b = req.body as Record<string, string>;
  const g = grants.get(b.code);
  grants.delete(b.code);
  if (!g || Date.now() - g.at > 5 * 60_000) return void res.status(400).json({ error: 'invalid_grant' });
  if (b.client_id !== g.clientId || b.client_secret !== 'ahead-dev-secret' || b.redirect_uri !== g.redirectUri) return void res.status(400).json({ error: 'invalid_client' });
  if (createHash('sha256').update(b.code_verifier ?? '').digest('base64url') !== g.challenge) return void res.status(400).json({ error: 'invalid_grant', error_description: 'PKCE verifier does not match' });
  const now = Math.floor(Date.now() / 1000);
  const idToken = [b64url({ alg: 'none', typ: 'JWT' }), b64url({ iss: `${BASE}/${p}`, aud: g.clientId, iat: now, exp: now + 3600, nonce: g.nonce, ...g.claims }), 'dev'].join('.');
  res.json({ token_type: 'Bearer', expires_in: 3600, access_token: randomBytes(16).toString('hex'), id_token: idToken });
});

app.listen(PORT, () => console.log(`OAuth dev stand-in on ${BASE} (google, microsoft)`));
