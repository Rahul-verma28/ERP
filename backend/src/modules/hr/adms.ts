import express, { Router, type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import { db, withPlatform, withTenant } from '../../kernel/db';
import { savePunches, type RawPunch } from './devices';

// ADMS ("push" / iclock): how eSSL and ZKTeco attendance machines send punches to a server.
// The machine is set up with our address in its Cloud server menu and then, on its own:
//   GET  /iclock/cdata?SN=…&options=all     asks for its settings (we answer where to resume from)
//   POST /iclock/cdata?SN=…&table=ATTLOG     sends punches, one per line: PIN, time, state, verify…
//   POST /iclock/cdata?SN=…&table=OPERLOG    sends user changes (we keep only PIN and name)
//   GET  /iclock/getrequest?SN=…             asks every few seconds if we have a command for it
//   POST /iclock/devicecmd?SN=…              reports how a command went
// Answers are plain text. A machine is accepted only if a business added its serial number.
// Fingerprint and face templates, photos, passwords and card numbers are never stored: we don't
// ask for them, and any that arrive are dropped unread.

const router = Router();
router.use(express.text({ type: () => true, limit: '5mb' }));

// A machine calls every few seconds and sends punches in bursts; this only stops a flood
router.use(rateLimit({
  windowMs: 60_000,
  limit: 300,
  standardHeaders: false,
  legacyHeaders: false,
  keyGenerator: (req) => `adms:${String(req.query.SN ?? '')}:${req.ip}`,
  handler: (_req, res) => { res.status(429).type('text/plain').send('Too many requests'); },
}));

const SERIAL = /^[A-Za-z0-9\-_]{6,40}$/;
type Device = { id: string; tenantId: string; isActive: boolean; lastSeenAt: Date | null; lastIp: string | null; attStamp: string | null; operStamp: string | null; pendingCommand: string | null; commandId: number; commandSentAt: Date | null; info: unknown };

const text = (res: Response, body: string, status = 200) => res.status(status).type('text/plain').send(body);

/** The registered, active machine making this call, with its last-seen time refreshed */
async function machine(req: Request, res: Response): Promise<Device | null> {
  const sn = String(req.query.SN ?? '').trim().toUpperCase();
  if (!SERIAL.test(sn)) { text(res, 'Unknown device', 400); return null; }
  const d = await withPlatform(() => db().hrDevice.findUnique({ where: { serialNumber: sn } }));
  if (!d) { console.warn(`[adms] call from a machine nobody added: ${sn} (${req.ip})`); text(res, 'Unknown device', 403); return null; }
  if (!d.isActive) { text(res, 'Device not active', 403); return null; }
  // Note the call at most every 30 seconds, or when the address changes
  const ip = String(req.ip ?? '').slice(0, 64) || null;
  if (!d.lastSeenAt || Date.now() - d.lastSeenAt.getTime() > 30_000 || d.lastIp !== ip) {
    await withTenant({ kind: 'system', tenantId: d.tenantId }, () => db().hrDevice.update({ where: { id: d.id }, data: { lastSeenAt: new Date(), lastIp: ip } }));
  }
  return d;
}

const handle = (fn: (req: Request, res: Response) => Promise<void>) => async (req: Request, res: Response) => {
  try {
    await fn(req, res);
  } catch (e) {
    console.error('[adms]', req.method, req.path, req.query.SN, e);
    if (!res.headersSent) text(res, 'ERROR', 500);
  }
};

const lines = (body: unknown) => (typeof body === 'string' ? body : '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

/** ATTLOG lines: PIN \t YYYY-MM-DD HH:MM:SS \t state \t verify \t workcode … */
export function parseAttlog(body: unknown): RawPunch[] {
  return lines(body).map((l) => {
    const f = l.split('\t');
    return { code: (f[0] ?? '').trim(), at: (f[1] ?? '').trim(), state: Number(f[2]) || 0, verify: Number(f[3]) || 0 };
  });
}

/** OPERLOG lines: only "USER PIN=…\tName=…" is read; FP, FACE, BIODATA, USERPIC and the rest are dropped */
export function parseUsers(body: unknown): { pin: string; name: string | null }[] {
  const out: { pin: string; name: string | null }[] = [];
  for (const l of lines(body)) {
    if (!l.startsWith('USER ')) continue;
    const kv = Object.fromEntries(l.slice(5).split('\t').map((p) => { const i = p.indexOf('='); return [p.slice(0, i).trim(), p.slice(i + 1).trim()]; }));
    const pin = String(kv.PIN ?? '').trim();
    if (/^[0-9A-Za-z]{1,20}$/.test(pin)) out.push({ pin, name: kv.Name ? String(kv.Name).slice(0, 80) : null });
  }
  return out;
}

/** "INFO=Ver 6.60 Apr 25 2019,2,0,15,192.168.1.201,…": firmware, users, fingerprints, punches, IP */
function parseInfo(raw: unknown) {
  if (typeof raw !== 'string' || !raw) return null;
  const f = raw.split(',');
  return { firmware: f[0]?.slice(0, 80) ?? null, users: Number(f[1]) || 0, punchesOnMachine: Number(f[3]) || 0, machineIp: f[4]?.slice(0, 40) ?? null };
}

// The machine starting up or reconnecting: tell it where to resume and what to send
router.get('/cdata', handle(async (req, res) => {
  const d = await machine(req, res);
  if (!d) return;
  const sn = String(req.query.SN).toUpperCase();
  text(res, [
    `GET OPTION FROM: ${sn}`,
    `ATTLOGStamp=${d.attStamp ?? 'None'}`,
    `OPERLOGStamp=${d.operStamp ?? 'None'}`,
    'ATTPHOTOStamp=None',
    'ErrorDelay=30',
    'Delay=10',
    'TransTimes=00:00;14:05',
    'TransInterval=1',
    // Punches and user names only: no fingerprints, faces or photos
    'TransFlag=TransData AttLog\tOpLog\tEnrollUser\tChgUser',
    'Realtime=1',
    'Encrypt=None',
    'ServerVer=2.4.1',
    'PushProtVer=2.4.1',
  ].join('\n'));
}));

router.post('/cdata', handle(async (req, res) => {
  const d = await machine(req, res);
  if (!d) return;
  const table = String(req.query.table ?? '').toUpperCase();
  const stamp = typeof req.query.Stamp === 'string' && /^\d{1,20}$/.test(req.query.Stamp) ? req.query.Stamp : null;
  if (table === 'ATTLOG') {
    const rows = parseAttlog(req.body);
    const r = await withTenant({ kind: 'system', tenantId: d.tenantId }, async () => {
      const out = await savePunches(d.tenantId, d.id, rows, 'device');
      if (stamp) await db().hrDevice.update({ where: { id: d.id }, data: { attStamp: stamp } });
      return out;
    });
    text(res, `OK: ${r.received}`);
    return;
  }
  if (table === 'OPERLOG') {
    const users = parseUsers(req.body);
    await withTenant({ kind: 'system', tenantId: d.tenantId }, async () => {
      for (const u of users) {
        await db().hrDeviceUser.upsert({ where: { deviceId_pin: { deviceId: d.id, pin: u.pin } }, create: { tenantId: d.tenantId, deviceId: d.id, pin: u.pin, name: u.name }, update: { name: u.name } });
      }
      if (stamp) await db().hrDevice.update({ where: { id: d.id }, data: { operStamp: stamp } });
    });
    text(res, `OK: ${lines(req.body).length}`);
    return;
  }
  // Photos, biometric data and anything else: acknowledged so the machine moves on, never kept
  text(res, `OK: ${lines(req.body).length}`);
}));

// Every few seconds: anything for me? One command at a time, sent again if not answered in a minute
router.get('/getrequest', handle(async (req, res) => {
  const d = await machine(req, res);
  if (!d) return;
  const info = parseInfo(req.query.INFO);
  const resend = d.pendingCommand && (!d.commandSentAt || Date.now() - d.commandSentAt.getTime() > 60_000);
  if (info || resend) {
    await withTenant({ kind: 'system', tenantId: d.tenantId }, () => db().hrDevice.update({
      where: { id: d.id },
      data: { ...(info ? { info: { ...((d.info as object) ?? {}), ...info } } : {}), ...(resend ? { commandSentAt: new Date() } : {}) },
    }));
  }
  text(res, resend ? `C:${d.commandId}:${d.pendingCommand}` : 'OK');
}));

// "ID=3&Return=0&CMD=CHECK": the machine did (or failed) the command
router.post('/devicecmd', handle(async (req, res) => {
  const d = await machine(req, res);
  if (!d) return;
  for (const l of lines(req.body)) {
    const p = new URLSearchParams(l);
    if (Number(p.get('ID')) === d.commandId && d.pendingCommand) {
      await withTenant({ kind: 'system', tenantId: d.tenantId }, () => db().hrDevice.update({ where: { id: d.id }, data: { pendingCommand: null } }));
      if (p.get('Return') !== '0') console.warn(`[adms] ${req.query.SN} answered command ${d.commandId} with ${p.get('Return')}`);
    }
  }
  text(res, 'OK');
}));

router.get('/ping', handle(async (req, res) => {
  if (await machine(req, res)) text(res, 'OK');
}));

export default router;
