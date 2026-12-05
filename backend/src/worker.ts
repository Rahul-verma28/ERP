import { relayOnce } from './modules/events/outbox';
import { ALREADY_RUNNING, JOB_KEYS, runTracked } from './modules/system/jobs';
import { runDueAutomations } from './modules/automation/engine';
import { runSearchIndex } from './modules/ai/search';

// Background work (LLD §2.1 worker.ts). Runs in-process in development; in production
// this becomes its own process with BullMQ queues and Redis-backed schedules.

const BASE_DELAY_MS = 1000;
const MAX_DELAY_MS = 60_000;

let stopped = false;
let relayTimer: NodeJS.Timeout | undefined;
let hourlyTimer: NodeJS.Timeout | undefined;
let automationTimer: NodeJS.Timeout | undefined;
let indexTimer: NodeJS.Timeout | undefined;

/** New and changed records get their smart-search vectors, every two minutes */
async function indexLoop() {
  try {
    await runSearchIndex();
  } catch (e) {
    console.error('[worker] search index:', e instanceof Error ? e.message : e);
  } finally {
    if (!stopped) indexTimer = setTimeout(indexLoop, 120_000);
  }
}

/** Automation runs that are due, every few seconds (each run claims itself, so several servers are safe) */
async function automationLoop() {
  try {
    while ((await runDueAutomations()) > 0) {
      /* drain */
    }
  } catch (e) {
    console.error('[worker] automation:', e instanceof Error ? e.message.trim().split('\n').pop() : e);
  } finally {
    if (!stopped) automationTimer = setTimeout(automationLoop, 5000);
  }
}
let failures = 0;

/** Relay loop with exponential back-off while the database is unreachable (no log spam). */
async function relayLoop() {
  try {
    while ((await relayOnce()) > 0) {
      /* drain */
    }
    if (failures > 0) console.log('[worker] database reachable again, relay resumed');
    failures = 0;
  } catch (e) {
    failures++;
    // Log the first failure and then only every 10th, with the short reason
    if (failures === 1 || failures % 10 === 0) {
      const reason = e instanceof Error ? e.message.trim().split('\n').pop() : String(e);
      console.error(`[worker] relay failed (${failures}x), retrying with back-off: ${reason}`);
    }
  } finally {
    if (!stopped) {
      const delay = failures ? Math.min(MAX_DELAY_MS, BASE_DELAY_MS * 2 ** Math.min(failures, 6)) : BASE_DELAY_MS;
      relayTimer = setTimeout(relayLoop, delay);
    }
  }
}

export function startWorker() {
  stopped = false;
  relayTimer = setTimeout(relayLoop, BASE_DELAY_MS);
  automationTimer = setTimeout(automationLoop, 3000);
  indexTimer = setTimeout(indexLoop, 20_000);
  // Each run is recorded for Console › System health
  const hourly = async () => {
    for (const key of JOB_KEYS) {
      const error = await runTracked(key);
      if (error && error !== ALREADY_RUNNING) console.error(`[worker] ${key}:`, error);
    }
  };
  hourlyTimer = setInterval(hourly, 60 * 60 * 1000);
  setTimeout(hourly, 5000);
  console.log(`⚙️  Worker started (background events every second; hourly: ${JOB_KEYS.join(', ')})`);
}

export function stopWorker() {
  stopped = true;
  clearTimeout(relayTimer);
  clearInterval(hourlyTimer);
  clearTimeout(automationTimer);
  clearTimeout(indexTimer);
}
