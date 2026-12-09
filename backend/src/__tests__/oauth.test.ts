import { describe, expect, it } from 'vitest';
import { MS_CONSUMER_TENANT, readIdentity, readState, safeNext } from '../modules/identity/oauth';
import { signPurposeToken } from '../modules/identity/tokens';

// Sign in with Google / Microsoft: the id token checks and the email trust rules.

const now = Date.UTC(2026, 11, 8, 12, 0, 0);
const exp = Math.floor(now / 1000) + 600;
const google = { clientId: 'g-client', nonce: 'n-1', issuerOk: (iss: string) => iss === 'https://accounts.google.com', now };
const msIssuer = (iss: string, c: Record<string, unknown>) => iss === `https://login.microsoftonline.com/${c.tid}/v2.0`;
const microsoft = { clientId: 'm-client', nonce: 'n-2', issuerOk: msIssuer, now };
const gClaims = { iss: 'https://accounts.google.com', aud: 'g-client', exp, nonce: 'n-1', sub: '1234', email: 'Ravi@Gmail.com', email_verified: true, name: 'Ravi Kumar' };

describe('Google id token', () => {
  it('reads a good token and lower-cases the email', () => {
    expect(readIdentity('google', gClaims, google)).toEqual({ provider: 'google', subject: '1234', email: 'ravi@gmail.com', emailVerified: true, name: 'Ravi Kumar' });
  });

  it.each([
    ['issuer', { iss: 'https://evil.example' }],
    ['audience', { aud: 'someone-else' }],
    ['expired', { exp: Math.floor(now / 1000) - 3600 }],
    ['nonce', { nonce: 'replayed' }],
    ['subject', { sub: '' }],
  ])('refuses a wrong %s', (reason, change) => {
    expect(() => readIdentity('google', { ...gClaims, ...change }, google)).toThrow(expect.objectContaining({ details: { reason } }));
  });

  it('accepts an audience list that includes the client', () => {
    expect(readIdentity('google', { ...gClaims, aud: ['other', 'g-client'] }, google).subject).toBe('1234');
  });

  it('treats an unverified email as unverified', () => {
    expect(readIdentity('google', { ...gClaims, email_verified: false }, google).emailVerified).toBe(false);
    expect(readIdentity('google', { ...gClaims, email_verified: 'true' }, google).emailVerified).toBe(true);
  });

  it('needs an email', () => {
    expect(() => readIdentity('google', { ...gClaims, email: undefined }, google)).toThrow(expect.objectContaining({ details: { reason: 'no_email' } }));
  });
});

describe('Microsoft id token', () => {
  const work = { iss: 'https://login.microsoftonline.com/72f988bf-86f1-41af-91ab-2d7cd011db47/v2.0', tid: '72f988bf-86f1-41af-91ab-2d7cd011db47', aud: 'm-client', exp, nonce: 'n-2', sub: 'abc', name: 'Asha Rao' };

  it('vouches for personal accounts only', () => {
    const personal = { ...work, tid: MS_CONSUMER_TENANT, iss: `https://login.microsoftonline.com/${MS_CONSUMER_TENANT}/v2.0`, email: 'asha@outlook.com' };
    expect(readIdentity('microsoft', personal, microsoft).emailVerified).toBe(true);
    expect(readIdentity('microsoft', { ...work, email: 'asha@contoso.com' }, microsoft).emailVerified).toBe(false);
    // ...unless the organisation's domain is verified (optional claim xms_edov)
    expect(readIdentity('microsoft', { ...work, email: 'asha@contoso.com', xms_edov: true }, microsoft).emailVerified).toBe(true);
  });

  it('falls back to the sign-in name when email is missing, unverified', () => {
    const id = readIdentity('microsoft', { ...work, preferred_username: 'Asha@Contoso.com' }, microsoft);
    expect(id).toMatchObject({ email: 'asha@contoso.com', emailVerified: false });
  });

  it('checks the issuer against the account tenant', () => {
    expect(() => readIdentity('microsoft', { ...work, email: 'a@b.co', tid: MS_CONSUMER_TENANT }, microsoft)).toThrow(expect.objectContaining({ details: { reason: 'issuer' } }));
  });
});

describe('return address and state', () => {
  it('keeps only same-site paths', () => {
    expect(safeNext('/app/m/sales')).toBe('/app/m/sales');
    expect(safeNext('//evil.example')).toBe('');
    expect(safeNext('/\\evil.example')).toBe('');
    expect(safeNext('https://evil.example')).toBe('');
    expect(safeNext(undefined)).toBe('');
  });

  it('reads only a signed state for a known provider', () => {
    expect(readState('junk')).toBeNull();
    expect(readState(signPurposeToken('oauth_state', { p: 'github', intent: 'signin', next: '', uid: '', bind: 'x' }, 60))).toBeNull();
    expect(readState(signPurposeToken('other_purpose', { p: 'google', intent: 'signin', next: '', uid: '', bind: 'x' }, 60))).toBeNull();
    expect(readState(signPurposeToken('oauth_state', { p: 'google', intent: 'signup', next: '/app', uid: '', bind: 'x' }, 60))).toMatchObject({ p: 'google', intent: 'signup', next: '/app' });
  });
});
