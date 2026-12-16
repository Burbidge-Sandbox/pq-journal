/** Client for /api/hl-sync (synced mode only). The server answers with counts, never trade data or the wallet. */

export interface HlSyncCounts {
  ok: true;
  skipped?: 'throttled';
  inserted: number;
  updated: number;
  unchanged: number;
  open: number;
  ignoredFills: number;
  accountCreated: boolean;
}

export async function syncHyperliquid(mode: 'auto' | 'manual'): Promise<HlSyncCounts> {
  const res = await fetch('/api/hl-sync', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mode }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? `Hyperliquid sync failed: ${res.status}`);
  return body as HlSyncCounts;
}
