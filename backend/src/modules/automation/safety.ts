import { createHmac } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

// Guards for steps that leave the ERP: a web address must be a public server (never our own
// network or a cloud metadata address), and SMS keep to quiet hours and the TRAI window.

/** Private, loopback, link-local, carrier-grade NAT, multicast and reserved addresses */
export function privateAddress(ip: string): boolean {
  if (isIP(ip) === 4) {
    const [a, b] = ip.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
  }
  const v6 = ip.toLowerCase();
  if (v6.startsWith('::ffff:')) return privateAddress(v6.slice(7));
  return v6 === '::' || v6 === '::1' || v6.startsWith('fc') || v6.startsWith('fd') || v6.startsWith('fe8') || v6.startsWith('fe9') || v6.startsWith('fea') || v6.startsWith('feb') || v6.startsWith('ff');
}

/** Refuses an address that is not https or that points inside a private network */
export async function assertPublicUrl(raw: string): Promise<URL> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('Not a web address');
  }
  if (url.protocol !== 'https:') throw new Error('Only https:// addresses are allowed');
  if (url.username || url.password) throw new Error('Addresses with a login in them are not allowed');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (/^(localhost|.*\.local|.*\.internal|.*\.localhost)$/i.test(host)) throw new Error('That address is inside a private network');
  const addresses = isIP(host) ? [{ address: host }] : await lookup(host, { all: true }).catch(() => []);
  if (!addresses.length) throw new Error('That address could not be found');
  if (addresses.some((a) => privateAddress(a.address))) throw new Error('That address is inside a private network');
  return url;
}

/** X-Ahead-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "t.body">, like Stripe's */
export function signBody(secret: string, body: string, at = Math.floor(Date.now() / 1000)) {
  return `t=${at},v1=${createHmac('sha256', secret).update(`${at}.${body}`).digest('hex')}`;
}

const istHour = (d: Date) => new Date(d.getTime() + 330 * 60_000).getUTCHours();

/** The next moment (UTC) when India time reaches this hour */
export function nextIstHour(hour: number, now = new Date()): Date {
  const ist = new Date(now.getTime() + 330 * 60_000);
  const target = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate(), hour, 0, 0) - 330 * 60_000);
  return target.getTime() > now.getTime() ? target : new Date(target.getTime() + 86_400_000);
}

const inside = (h: number, from: number, to: number) => (from <= to ? h >= from && h < to : h >= from || h < to);

/**
 * When an SMS may go: never in the business's quiet hours, and promotional SMS only 10 AM–9 PM
 * (TRAI). Returns null to send now, or when to try again.
 */
export function smsHoldUntil(purpose: 'transactional' | 'promotional', quiet: { enabled: boolean; from: number; to: number }, now = new Date()): Date | null {
  const h = istHour(now);
  if (quiet.enabled && inside(h, quiet.from, quiet.to)) return nextIstHour(quiet.to, now);
  if (purpose === 'promotional' && !inside(h, 10, 21)) return nextIstHour(10, now);
  return null;
}
