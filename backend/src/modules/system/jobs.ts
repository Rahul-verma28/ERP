import { prisma } from '../../kernel/db';
import { JobTally, reason } from '../../kernel/jobs';
import { runCleanup } from './cleanup';
import { runSupportAutoClose } from '../support/jobs';
import { runTaskReminders } from '../tasks/jobs';
import { runHrLeavers } from '../hr/jobs';
import { runConsoleSync } from '../licensing/consoleSync';
import { runAiSweep } from '../ai/jobs';
import { runDigests } from '../ai/digest';
import { runAutomationScan } from '../automation/engine';

// The ERP's scheduled jobs and their last run. Trials, renewals and billing belong to the Console
// (docs/architecture/console-erp-split.md). The worker runs these hourly; an Admin can run one now. Each job is safe to run again: it only acts on what is due, and each
// item in it runs on its own, so one bad business never stops the rest.

export const JOBS = {
  support_auto_close: { label: 'Close solved tickets', text: 'Closes resolved tickets the customer did not reopen, after the days set in Customer Service', run: () => runSupportAutoClose() },
  task_reminders: { label: 'Task reminders', text: 'Tells people their task is due, on the day each business chose in Settings › Tasks', run: () => runTaskReminders() },
  hr_leavers: { label: 'Staff who left', text: 'Marks people on notice as left once their last day has passed', run: () => runHrLeavers() },
  console_sync: { label: 'Console sync', text: 'Picks up licences from the AHEAD Console and sends it each business’s usage', run: () => runConsoleSync() },
  automation_scan: { label: 'Automation dates and schedules', text: 'Starts automation rules whose date or schedule has come (due reminders, weekly lists)', run: () => runAutomationScan() },
  ai_sweep: { label: 'AI clean-up', text: 'Gives back AI credits held by answers that never finished, and deletes chats older than each business keeps them', run: () => runAiSweep() },
  ai_digest: { label: 'Morning summaries', text: 'Emails each person who asked for it a short summary of their business, at the hour they chose', run: () => runDigests() },
  cleanup: { label: 'Clean-up', text: 'Removes files nobody kept, used sign-in codes, old sessions and old background events', run: () => runCleanup() },
} as const satisfies Record<string, { label: string; text: string; run: () => Promise<JobTally> }>;
export type JobKey = keyof typeof JOBS;
export const JOB_KEYS = Object.keys(JOBS) as JobKey[];

/** Returned when the job is already running (on this or another server) */
export const ALREADY_RUNNING = 'Already running. Try again when this run ends.';

/** A run that dies holds its lock no longer than this */
const LEASE_MINUTES = 30;

/** Take the job's lock; false if another run holds it */
async function lock(key: JobKey) {
  await prisma.jobRun.createMany({ data: [{ name: key }], skipDuplicates: true });
  const taken = await prisma.$executeRaw`
    UPDATE job_runs SET locked_until = now() + make_interval(mins => ${LEASE_MINUTES}::int), last_started_at = now()
     WHERE name = ${key} AND (locked_until IS NULL OR locked_until < now())`;
  return taken === 1;
}

/**
 * Run one job and record the outcome. Never throws; returns the error text if it failed (a crash,
 * or any item that failed), or null. Runs at most once at a time, across every server.
 */
export async function runTracked(key: JobKey): Promise<string | null> {
  let locked: boolean;
  try {
    locked = await lock(key);
  } catch (e) {
    return `Could not start: ${reason(e)}`;
  }
  if (!locked) return ALREADY_RUNNING; // that run records its own outcome

  let tally: JobTally | null = null;
  let crash: string | null = null;
  try {
    tally = await JOBS[key].run();
  } catch (e) {
    crash = reason(e);
  }
  const failed = crash ?? (tally && tally.failed ? `${tally.failed} of ${tally.done + tally.failed} failed. ${tally.errors.join(' | ')}`.slice(0, 1000) : null);
  const now = new Date();
  await prisma.jobRun
    .update({
      where: { name: key },
      data: {
        lockedUntil: null,
        lastFinishedAt: now,
        runs: { increment: 1 },
        lastSummary: tally ? tally.summary() : 'Stopped with an error',
        ...(failed ? { lastError: failed, failures: { increment: 1 } } : { lastError: null, lastOkAt: now }),
      },
    })
    .catch((e) => console.error(`[jobs] could not record ${key}:`, reason(e)));
  if (tally && (tally.done || tally.failed || tally.notes.length)) console.log(`[jobs] ${key}: ${tally.summary()}`);
  return failed;
}
