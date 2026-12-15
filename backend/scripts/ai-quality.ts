import 'dotenv/config';
import { prisma } from '../src/kernel/db';
import { aiQuality } from '../src/modules/ai/quality';

// AI quality for the AHEAD team: npm run ai:quality -- [--days 30] [--tenant <id>] [--json]
// Counts only (no question or answer text). Without --tenant it covers every business.
const arg = (k: string) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : undefined; };

(async () => {
  const days = Number(arg('days') ?? 30);
  const tenant = arg('tenant');
  const q = await aiQuality(tenant ? [tenant] : null, days);
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify(q, null, 2));
  } else {
    console.log(`AI quality, last ${days} days${tenant ? ` for ${tenant}` : ', all businesses'}\n`);
    console.table(q.features.map((f) => ({ feature: f.feature, calls: f.calls, 'failed %': f.failedPct, 'avg s': f.avgMs / 1000, 'slow s (p95)': f.p95Ms / 1000, '$ per call': f.costPerCallUsd, 'credits/call': f.creditsPerCall, flagged: f.flagged })));
    console.log(`Ask AHEAD answers: ${q.answers.total}, numbers checked ${q.answers.verifiedPct}% · thumbs up ${q.answers.up}, down ${q.answers.down} (${q.answers.downPct}% of rated)`);
    console.log(`Bill capture: ${q.captures.read} read, ${q.captures.failed} failed, ${q.captures.saved} saved as bills, total right on ${q.captures.totalRightPct}% of those`);
    console.log(`Safety flags: injection in question ${q.flags.injection_question}, in record text ${q.flags.injection_data}, prompt leak stopped ${q.flags.prompt_leak}`);
  }
  await prisma.$disconnect();
  // Background timers in the app's modules would keep the process open
  process.exit(0);
})();
