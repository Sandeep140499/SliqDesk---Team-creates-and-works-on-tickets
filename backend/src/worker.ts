import { setTimeout as delay } from 'node:timers/promises';
import { config } from './config.js';
import { Store } from './db.js';
import { readSlaSettings, runSlaSweep } from './sla.js';

async function main() {
  const settings = readSlaSettings();
  const store = new Store(config.databaseUrl);
  const shutdown = new AbortController();
  function stop() {
    shutdown.abort();
  }
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  try {
    const schema = await store.get<{ ready: boolean }>(
      "SELECT to_regclass('events') IS NOT NULL AS ready",
    );
    if (!schema?.ready)
      throw new Error('Realtime schema is missing. Start the API once before starting the worker.');
    console.log('SliqDesk SLA worker online.');
    console.log(`Response deadline: ${settings.timeoutSeconds} seconds.`);
    console.log(`Check interval: ${settings.pollIntervalMs} milliseconds.`);
    while (!shutdown.signal.aborted) {
      try {
        const flagged = await runSlaSweep(store, settings.timeoutSeconds);
        if (flagged > 0) console.log(`Flagged ${flagged} ticket(s) as overdue.`);
      } catch (error) {
        console.error(
          'SLA check failed:',
          error instanceof Error ? error.message : 'Unknown error',
        );
        if (process.argv.includes('--once')) throw error;
      }
      if (shutdown.signal.aborted || process.argv.includes('--once')) break;
      try {
        await delay(settings.pollIntervalMs, undefined, { signal: shutdown.signal });
      } catch (error) {
        if (!shutdown.signal.aborted) throw error;
      }
    }
  } finally {
    process.removeListener('SIGINT', stop);
    process.removeListener('SIGTERM', stop);
    await store.close();
  }
}
main().catch((error: unknown) => {
  console.error('Worker startup failed:', error instanceof Error ? error.message : 'Unknown error');
  process.exitCode = 1;
});
