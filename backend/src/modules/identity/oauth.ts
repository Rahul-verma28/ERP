import { createHash, createHmac, randomBytes } from 'node:crypto';
import type { Request, Response } from 'express';
import { env, isDev } from '../../config/env';
import { AppError } from '../../kernel/errors';
import { db } from '../../kernel/db';
import { signPurposeToken, verifyPurposeToken } from './tokens';

// Sign in with Google or Microsoft: OpenID Connect, authorization code flow with PKCE.
//
//   start     the browser asks for the provider's address; we set a random key in an HttpOnly
//             cookie and derive the PKCE verifier and the nonce from it, so nothing secret is in
//             the address bar and the answer only works in the browser that started it
//   callback  the provider sends the browser back with a code; we swap it for an id token
//             straight from the provider over TLS (so its claims can be trusted without checking
//             the signature, OIDC Core 3.1.3.7), check issuer, audience, expiry and nonce
//
// Who the person is then decides: a connected account signs in; a new email starts signup with
// the name and email filled in (the mobile code is still asked); an email AHEAD already has is
// connected only when the provider vouches for it (Google's email_verified, a personal Microsoft
// account, or Microsoft's xms_edov), otherwise the person signs in once and connects it.

export const PROVIDERS = ['google', 'microsoft'] as const;
export type Provider = (typeof PROVIDERS)[number];
export const PROVIDER_LABEL: Record<Provider, string> = { google: 'Google', microsoft: 'Microsoft' };
export type OAuthIntent = 'signin' | 'signup' | 'connect';

/** Personal Microsoft accounts (outlook.com, hotmail.com…) all sign in through this tenant */
export const MS_CONSUMER_TENANT = '9188040d-6c67-4c5b-b112-36a304b66dad';

/** The cookie that ties the provider's answer to this browser */
const STATE_COOKIE = 'ahead_oauth';
const STATE_PATH = '/api/v1/auth/oauth';
/** A Google/Microsoft sign-up waiting for the mobile code and business details */
export const PENDING_COOKIE = 'ahead_oauth_signup';
const PENDING_PATH = '/api/v1/auth';
/** The two-step challenge after a Google/Microsoft sign-in, picked up by the sign-in page */
const STEP_COOKIE = 'ahead_oauth_step';
const STATE_TTL_SEC = 10 * 60;
const PENDING_TTL_SEC = 30 * 60;

interface ProviderConfig {
  authorizeUrl: string;
  tokenUrl: string;
  clientId: string;
  clientSecret: string;
  /** Checks the id token's issuer (Microsoft's names the account's tenant) */
  issuerOk: (iss: string, claims: Claims) => boolean;
}

type Claims = Record<string, unknown>;

/** Development stand-in for a provider that has no keys here (scripts/oauth-dev-provider.ts) */
function devProvider(p: Provider): ProviderConfig | null {
  if (!isDev || !env.OAUTH_DEV_URL) return null;
  const base = `${env.OAUTH_DEV_URL.replace(/\/$/, '')}/${p}`;
  return { authorizeUrl: `${base}/authorize`, tokenUrl: `${base}/token`, clientId: 'ahead-dev', clientSecret: 'ahead-dev-secret', issuerOk: (iss) => iss === base };
}

export function providerConfig(p: Provider): ProviderConfig | null {
  if (p === 'google') {
    if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) return devProvider(p);
    return {
      authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
      tokenUrl: 'https://oauth2.googleapis.com/token',
      clientId: env.GOOGLE_CLIENT_ID,
      clientSecret: env.GOOGLE_CLIENT_SECRET,
      issuerOk: (iss) => iss === 'https://accounts.google.com' || iss === 'accounts.google.com',
    };
  }
  if (!env.MICROSOFT_CLIENT_ID || !env.MICROSOFT_CLIENT_SECRET) return devProvider(p);
  const tenant = encodeURIComponent(env.MICROSOFT_TENANT);
  return {
    authorizeUrl: `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/authorize`,
    tokenUrl: `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`,
    clientId: env.MICROSOFT_CLIENT_ID,
    clientSecret: env.MICROSOFT_CLIENT_SECRET,
    // The common endpoint answers with the account's own tenant in the issuer
    issuerOk: (iss, c) => typeof c.tid === 'string' && /^[0-9a-f-]{36}$/i.test(c.tid) && iss === `https://login.microsoftonline.com/${c.tid}/v2.0`,
  };
}

/** Which buttons to show */
export const enabledProviders = () => Object.fromEntries(PROVIDERS.map((p) => [p, !!providerConfig(p)])) as Record<Provider, boolean>;

export const redirectUri = (p: Provider) => `${env.APP_URL.replace(/\/$/, '')}/api/v1/auth/oauth/${p}/callback`;

const b64url = (b: Buffer) => b.toString('base64url');
const derive = (key: string, use: string) => b64url(createHmac('sha256', env.JWT_SECRET).update(`oauth:${use}:${key}`).digest());
const bind = (key: string) => createHash('sha256').update(key).digest('hex').slice(0, 32);

/** Only same-site paths after sign-in, never another origin */
export const safeNext = (n: unknown) => (typeof n === 'string' && n.startsWith('/') && !n.startsWith('//') && !n.startsWith('/\\') && n.length <= 300 ? n : '');

/** Step 1: the provider's sign-in address, and the cookie that the answer must come back with */
export function beginOAuth(res: Response, p: Provider, opts: { intent: OAuthIntent; next?: string; userId?: string; loginHint?: string }) {
  const cfg = providerConfig(p);
  if (!cfg) throw new AppError('FEATURE_DISABLED', `Sign-in with ${PROVIDER_LABEL[p]} is not set up.`);
  const key = b64url(randomBytes(32));
  res.cookie(STATE_COOKIE, key, { httpOnly: true, secure: !isDev, sameSite: 'lax', path: STATE_PATH, maxAge: STATE_TTL_SEC * 1000 });
  const state = signPurposeToken('oauth_state', { p, intent: opts.intent, next: safeNext(opts.next), uid: opts.userId ?? '', bind: bind(key) }, STATE_TTL_SEC);
  const url = new URL(cfg.authorizeUrl);
  url.search = new URLSearchParams({
    client_id: cfg.clientId,
    redirect_uri: redirectUri(p),
    response_type: 'code',
    scope: 'openid email profile',
    state,
    nonce: derive(key, 'nonce'),
    code_challenge: b64url(createHash('sha256').update(derive(key, 'pkce')).digest()),
    code_challenge_method: 'S256',
    // Always let the person pick the account (a shared shop computer may be signed in as someone else)
    prompt: 'select_account',
    ...(opts.loginHint ? { login_hint: opts.loginHint } : {}),
  }).toString();
  return url.toString();
}

export type OAuthState = {
  p: Provider;
  intent: OAuthIntent;
  next: string;
  uid: string;
  bind: string;
};

/** The state is read before anything else, so even a failed answer goes back to the right page */
export function readState(state: unknown): OAuthState | null {
  if (typeof state !== 'string' || state.length > 4000) return null;
  try {
    const s = verifyPurposeToken<OAuthState>('oauth_state', state);
    return PROVIDERS.includes(s.p) ? s : null;
  } catch {
    return null;
  }
}

export interface OAuthIdentity {
  provider: Provider;
  subject: string;
  email: string;
  /** The provider vouches that this person owns the email */
  emailVerified: boolean;
  name: string;
}

const aud = (c: Claims) => (Array.isArray(c.aud) ? c.aud : [c.aud]);
const truthy = (v: unknown) => v === true || v === 'true' || v === 1 || v === '1';
const looksLikeEmail = (v: unknown): v is string => typeof v === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) && v.length <= 254;

/** Check an id token's claims and read who the person is (pure, so it is unit-tested) */
export function readIdentity(p: Provider, c: Claims, check: { clientId: string; nonce: string; issuerOk: (iss: string, c: Claims) => boolean; now?: number }): OAuthIdentity {
  const now = Math.floor((check.now ?? Date.now()) / 1000);
  const fail = (why: string) => new AppError('INVALID_CREDENTIALS', `${PROVIDER_LABEL[p]} sign-in could not be checked (${why}). Please try again.`, { reason: why });
  if (typeof c.iss !== 'string' || !check.issuerOk(c.iss, c)) throw fail('issuer');
  if (!aud(c).includes(check.clientId)) throw fail('audience');
  if (typeof c.exp !== 'number' || c.exp < now - 60) throw fail('expired');
  if (c.nonce !== check.nonce) throw fail('nonce');
  if (typeof c.sub !== 'string' || !c.sub || c.sub.length > 255) throw fail('subject');

  let email: unknown = c.email;
  let verified: boolean;
  if (p === 'google') {
    verified = truthy(c.email_verified);
  } else {
    // Work and school accounts may leave out email; their sign-in name is usually it, but unverified
    if (!looksLikeEmail(email) && looksLikeEmail(c.preferred_username)) email = c.preferred_username;
    verified = c.tid === MS_CONSUMER_TENANT || truthy(c.xms_edov);
  }
  if (!looksLikeEmail(email)) throw new AppError('VALIDATION_FAILED', `Your ${PROVIDER_LABEL[p]} account has no email address. Sign in another way.`, { reason: 'no_email' });
  const name = typeof c.name === 'string' && c.name.trim() ? c.name.trim().slice(0, 100) : [c.given_name, c.family_name].filter((x) => typeof x === 'string' && x).join(' ').slice(0, 100);
  return { provider: p, subject: c.sub, email: email.trim().toLowerCase(), emailVerified: verified, name };
}

/** Step 2: swap the code for an id token and read it */
export async function finishOAuth(req: Request, res: Response, state: OAuthState, code: string): Promise<OAuthIdentity> {
  const cfg = providerConfig(state.p);
  if (!cfg) throw new AppError('FEATURE_DISABLED', `Sign-in with ${PROVIDER_LABEL[state.p]} is not set up.`);
  const key = req.cookies?.[STATE_COOKIE];
  res.clearCookie(STATE_COOKIE, { path: STATE_PATH });
  // Another browser, a reused answer, or more than 10 minutes: start again
  if (typeof key !== 'string' || bind(key) !== state.bind) throw new AppError('OTP_TOKEN_INVALID', 'This sign-in took too long or was opened in another browser. Please try again.', { reason: 'expired' });

  let r: globalThis.Response;
  try {
    r = await fetch(cfg.tokenUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: redirectUri(state.p), client_id: cfg.clientId, client_secret: cfg.clientSecret, code_verifier: derive(key, 'pkce') }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new AppError('PROVIDER_UNAVAILABLE', `${PROVIDER_LABEL[state.p]} didn't answer. Please try again.`);
  }
  const body = (await r.json().catch(() => ({}))) as { id_token?: unknown; error?: string };
  if (!r.ok || typeof body.id_token !== 'string') {
    console.warn(`[oauth] ${state.p} token exchange failed: ${r.status} ${body.error ?? ''}`);
    throw new AppError('INVALID_CREDENTIALS', `${PROVIDER_LABEL[state.p]} sign-in didn't finish. Please try again.`, { reason: 'token' });
  }
  const part = body.id_token.split('.')[1];
  let claims: Claims;
  try {
    claims = JSON.parse(Buffer.from(part ?? '', 'base64url').toString('utf8')) as Claims;
  } catch {
    throw new AppError('INVALID_CREDENTIALS', `${PROVIDER_LABEL[state.p]} sign-in could not be checked. Please try again.`, { reason: 'token' });
  }
  return readIdentity(state.p, claims, { clientId: cfg.clientId, nonce: derive(key, 'nonce'), issuerOk: cfg.issuerOk });
}

// ── A sign-up that started with Google / Microsoft ──

export type PendingSignup = {
  provider: Provider;
  subject: string;
  email: string;
  /** '1' when the provider vouches for the email */
  emailVerified: string;
  name: string;
};

export function setPendingSignup(res: Response, id: OAuthIdentity) {
  const token = signPurposeToken('oauth_signup', { provider: id.provider, subject: id.subject, email: id.email, emailVerified: id.emailVerified ? '1' : '', name: id.name }, PENDING_TTL_SEC);
  res.cookie(PENDING_COOKIE, token, { httpOnly: true, secure: !isDev, sameSite: 'lax', path: PENDING_PATH, maxAge: PENDING_TTL_SEC * 1000 });
}

export function readPendingSignup(req: Request): PendingSignup | null {
  const token = req.cookies?.[PENDING_COOKIE];
  if (typeof token !== 'string') return null;
  try {
    const p = verifyPurposeToken<PendingSignup>('oauth_signup', token);
    return PROVIDERS.includes(p.provider) ? p : null;
  } catch {
    return null;
  }
}

export const clearPendingSignup = (res: Response) => res.clearCookie(PENDING_COOKIE, { path: PENDING_PATH });

// ── The two-step code after a Google / Microsoft sign-in ──

export function setPendingStep(res: Response, step: { mfaToken: string; email: string }) {
  res.cookie(STEP_COOKIE, signPurposeToken('oauth_step', step, 5 * 60), { httpOnly: true, secure: !isDev, sameSite: 'lax', path: STATE_PATH, maxAge: 5 * 60 * 1000 });
}

export function takePendingStep(req: Request, res: Response) {
  const token = req.cookies?.[STEP_COOKIE];
  res.clearCookie(STEP_COOKIE, { path: STATE_PATH });
  if (typeof token !== 'string') return null;
  try {
    return verifyPurposeToken<{ mfaToken: string; email: string }>('oauth_step', token);
  } catch {
    return null;
  }
}

// ── Connected accounts ──

export const listIdentities = (userId: string) =>
  db().userIdentity.findMany({ where: { userId }, select: { provider: true, email: true, createdAt: true, lastUsedAt: true }, orderBy: { createdAt: 'asc' } });

/** Connect a provider account to a person. Refuses one that already belongs to someone else. */
export async function connectIdentity(userId: string, id: OAuthIdentity) {
  const taken = await db().userIdentity.findUnique({ where: { provider_subject: { provider: id.provider, subject: id.subject } } });
  if (taken && taken.userId !== userId) throw new AppError('CONFLICT', `This ${PROVIDER_LABEL[id.provider]} account is already connected to another AHEAD login.`, { reason: 'taken' });
  if (taken) return db().userIdentity.update({ where: { id: taken.id }, data: { email: id.email, lastUsedAt: new Date() } });
  // One account per provider: connecting another replaces the old one
  await db().userIdentity.deleteMany({ where: { userId, provider: id.provider } });
  return db().userIdentity.create({ data: { userId, provider: id.provider, subject: id.subject, email: id.email } });
}
