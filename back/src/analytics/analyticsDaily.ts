import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import dataSource from '../common/database/dataSource.js';
import { AnalyticsDailyLockedError, runAnalyticsDaily, TypeOrmAnalyticsDailyStore } from './analyticsDailyJob.js';

/**
 * Daily analytics CLI for an external scheduler (00:10 KST). No in-process timer: the API runs on serverless instances.
 *   node dist/analytics/analyticsDaily.js                 recompute D-1..D-3 (KST) and delete raw rows older than 90 days
 *   node dist/analytics/analyticsDaily.js --date 2026-12-01 [--date …]   recompute only those KST dates (no deletion)
 * Exit codes: 0 done, 1 failed, 2 another run holds the lock (nothing changed).
 */
export function parseDailyArguments(args: string[]): string[] | undefined {
  const dates: string[] = [];
  for (let index = 0; index < args.length; index += 2) {
    if (args[index] !== '--date' || !args[index + 1]) throw new Error('Usage: analyticsDaily.js [--date YYYY-MM-DD]...');
    dates.push(args[index + 1]);
  }
  return dates.length > 0 ? dates : undefined;
}

async function main(): Promise<number> {
  const dates = parseDailyArguments(process.argv.slice(2));
  await dataSource.initialize();
  try {
    const result = await runAnalyticsDaily(new TypeOrmAnalyticsDailyStore(dataSource), { dates });
    for (const { date, episodes, views } of result.dates) {
      console.log(`analytics daily ${date}: ${episodes} episodes, ${views} views`);
    }
    if (result.deletedSessions !== null) console.log(`analytics daily: deleted ${result.deletedSessions} expired playback sessions`);
    return 0;
  } catch (error) {
    if (error instanceof AnalyticsDailyLockedError) {
      console.error(error.message);
      return 2;
    }
    throw error;
  } finally {
    await dataSource.destroy();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().then((code) => { process.exitCode = code; }, (error: unknown) => {
    console.error('Analytics daily run failed.', error);
    process.exitCode = 1;
  });
}
