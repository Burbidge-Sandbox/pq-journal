import { useCallback, useEffect, useRef, useState } from 'react';
import { syncHyperliquid, type HlSyncCounts } from '@/lib/api/hlSync';
import { LAST_AUTO_SYNC_KEY, shouldAutoSync, syncSummary } from '@/features/hyperliquid/autoSync';

export interface HyperliquidSync {
  syncing: boolean;
  status: string | null;
  error: string | null;
  sync: () => Promise<void>;
}

/**
 * Imports Hyperliquid fills through /api/hl-sync. Syncs once by itself when
 * `enabled` turns true (signed in, synced mode, journal loaded), throttled to
 * every 5 minutes; `sync` is the manual button. `onSynced` reloads trades.
 */
export function useHyperliquidSync(enabled: boolean, onSynced: (c: HlSyncCounts) => Promise<void> | void): HyperliquidSync {
  const [syncing, setSyncing] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const onSyncedRef = useRef(onSynced);
  useEffect(() => { onSyncedRef.current = onSynced; }, [onSynced]);
  const busy = useRef(false);

  const run = useCallback(async (mode: 'auto' | 'manual') => {
    if (busy.current) return;
    busy.current = true;
    setSyncing(true);
    setError(null);
    try {
      const counts = await syncHyperliquid(mode);
      setStatus(syncSummary(counts));
      if (!counts.skipped) await onSyncedRef.current(counts);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Hyperliquid sync failed');
    } finally {
      busy.current = false;
      setSyncing(false);
    }
  }, []);

  const autoRan = useRef(false);
  useEffect(() => {
    if (!enabled || autoRan.current) return;
    autoRan.current = true;
    let last: number | null = null;
    try { last = Number(localStorage.getItem(LAST_AUTO_SYNC_KEY)) || null; } catch { /* blocked */ }
    const now = Date.now();
    if (!shouldAutoSync(last, now)) return;
    try { localStorage.setItem(LAST_AUTO_SYNC_KEY, String(now)); } catch { /* blocked */ }
    void run('auto');
  }, [enabled, run]);

  const sync = useCallback(() => run('manual'), [run]);
  return { syncing, status, error, sync };
}
