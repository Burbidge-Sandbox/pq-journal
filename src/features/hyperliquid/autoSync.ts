import type { HlSyncCounts } from '@/lib/api/hlSync';

// The app syncs Hyperliquid by itself when you open it signed in, at most once
// every 5 minutes (the server enforces the same gap across devices). No cron:
// Vercel's free tier only runs one a day.

export const AUTO_SYNC_EVERY_MS = 5 * 60_000;
export const LAST_AUTO_SYNC_KEY = 'pq-hl-last-auto-sync';

export function shouldAutoSync(lastAt: number | null, now: number): boolean {
  return lastAt == null || !Number.isFinite(lastAt) || now - lastAt >= AUTO_SYNC_EVERY_MS;
}

/** One line for the button's status, e.g. "2 new, 1 updated". */
export function syncSummary(c: HlSyncCounts): string {
  if (c.skipped) return 'Up to date';
  const parts: string[] = [];
  if (c.inserted) parts.push(`${c.inserted} new`);
  if (c.updated) parts.push(`${c.updated} updated`);
  if (c.open) parts.push(`${c.open} open`);
  return parts.length ? parts.join(', ') : 'No new fills';
}
