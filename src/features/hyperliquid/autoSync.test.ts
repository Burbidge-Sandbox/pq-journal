import { describe, expect, it } from 'vitest';
import { AUTO_SYNC_EVERY_MS, shouldAutoSync, syncSummary } from '@/features/hyperliquid/autoSync';

describe('auto sync throttle', () => {
  it('runs on first open, then at most once every 5 minutes', () => {
    expect(shouldAutoSync(null, 1000)).toBe(true);
    expect(shouldAutoSync(1000, 1000 + AUTO_SYNC_EVERY_MS - 1)).toBe(false);
    expect(shouldAutoSync(1000, 1000 + AUTO_SYNC_EVERY_MS)).toBe(true);
    expect(shouldAutoSync(Number.NaN, 1000)).toBe(true);
  });

  it('summarizes counts', () => {
    const base = { ok: true as const, inserted: 0, updated: 0, unchanged: 3, open: 0, ignoredFills: 0, accountCreated: false };
    expect(syncSummary(base)).toBe('No new fills');
    expect(syncSummary({ ...base, inserted: 2, updated: 1, open: 1 })).toBe('2 new, 1 updated, 1 open');
    expect(syncSummary({ ...base, skipped: 'throttled' })).toBe('Up to date');
  });
});
