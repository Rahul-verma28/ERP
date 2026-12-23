// Dev only: prints an access token for the newest live session of a business owner, so a new endpoint
// can be checked over HTTP as app_user (row security on). Usage: npx tsx scripts/dev-token.ts [tenant name]
import { withPlatform, db } from '../src/kernel/db';
import { signAccessToken } from '../src/modules/identity/tokens';

async function main() {
  const name = process.argv[2];
  const out = await withPlatform(async () => {
    const tenantIds = name ? (await db().tenant.findMany({ where: { name: { contains: name, mode: 'insensitive' } }, select: { id: true } })).map((t) => t.id) : undefined;
    const session = await db().userSession.findFirst({
      where: { revokedAt: null, expiresAt: { gt: new Date() }, tenantId: tenantIds ? { in: tenantIds } : { not: null } },
      orderBy: { createdAt: 'desc' },
    });
    if (!session) throw new Error('No live session. Sign in once in the app first.');
    const member = await db().tenantMember.findFirst({ where: { tenantId: session.tenantId!, userId: session.userId } });
    const tenant = await db().tenant.findUnique({ where: { id: session.tenantId! }, select: { name: true } });
    return { token: signAccessToken({ sub: session.userId, tid: session.tenantId!, rid: member!.roleId, sid: session.id, ws: 'tenant' } as never), tenant: tenant?.name };
  });
  console.error(`Business: ${out.tenant}`);
  console.log(out.token);
  process.exit(0);
}
main().catch((e) => { console.error(e.message); process.exit(1); });
