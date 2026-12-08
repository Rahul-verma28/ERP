import { env } from './config/env';
import app from './app';
import { prisma } from './kernel/db';
import { startWorker, stopWorker } from './worker';

const server = app.listen(env.PORT, () => {
  console.log(`🚀 Server running on http://localhost:${env.PORT}`);
  console.log(`📡 Health check: http://localhost:${env.PORT}/api/v1/health`);
  if (env.RUN_WORKER) startWorker();
  void checkConsole();
});

/** Signup, plans and licences need the Console: say so loudly at start instead of failing a signup later */
async function checkConsole() {
  if (!env.CONSOLE_URL) return;
  const ok = await fetch(new URL('/api/v1/health', env.CONSOLE_URL), { signal: AbortSignal.timeout(3000) }).then((r) => r.ok).catch(() => false);
  if (ok) console.log(`🧭 Console reachable at ${env.CONSOLE_URL}`);
  else console.warn(`⚠️  Console NOT reachable at ${env.CONSOLE_URL}. Signup and plan changes will fail until it runs (start console-api in ../ERP-console).`);
}

async function shutdown() {
  stopWorker();
  server.close();
  await prisma.$disconnect();
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
