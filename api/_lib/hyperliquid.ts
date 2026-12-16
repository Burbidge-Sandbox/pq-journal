/**
 * Hyperliquid info API client for the auto-import (api/hl-sync.ts).
 *
 * Field names follow https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint:
 * decimals (px, sz, startPosition, closedPnl, fee, triggerPx, usdc) are strings,
 * times (ms), tid and oid are numbers.
 *
 * The wallet address is passed in by the caller and never appears in an
 * error message, so a failed call can't leak it into a response or a log.
 */

const HYPERLIQUID_INFO_URL = 'https://api.hyperliquid.xyz/info';

/** Safety stop for paging. 2000 fills per page (500 for some ranges) × 50 pages is far past the 10,000 HL keeps. */
const MAX_PAGES = 50;

export interface HlFill {
  coin: string;
  px: string;
  sz: string;
  side: 'A' | 'B';          // B = buy (bid), A = sell (ask)
  time: number;             // ms
  startPosition: string;    // signed position before this fill
  dir: string;              // "Open Long", "Close Short", "Long > Short", "Buy" (spot) ...
  closedPnl: string;
  fee: string;              // total fee incl. builder fee; negative = rebate
  tid: number;
  oid: number;
  hash: string;
}

export interface HlHistoricalOrder {
  order: {
    coin: string;
    side: 'A' | 'B';
    oid: number;
    timestamp: number;
    isTrigger: boolean;
    triggerPx: string;
    orderType: string;      // "Stop Market", "Stop Limit", "Take Profit Market", "Limit", ...
    reduceOnly: boolean;
    isPositionTpsl: boolean;
  };
  status: string;
  statusTimestamp: number;
}

export interface HlFunding {
  time: number;
  hash: string;
  delta: { type: string; coin: string; usdc: string };
}

export type InfoFetch = typeof fetch;

async function info<T>(body: Record<string, unknown>, fetchImpl: InfoFetch): Promise<T> {
  const res = await fetchImpl(HYPERLIQUID_INFO_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  // Status only: the response body can echo the request, which holds the wallet.
  if (!res.ok) throw new Error(`Hyperliquid ${String(body.type)} failed: HTTP ${res.status}`);
  return (await res.json()) as T;
}

/**
 * Page through a time-ranged endpoint. Each page starts at the last time seen
 * (inclusive, so items sharing that millisecond aren't skipped); `key`
 * de-duplicates the overlap. Stops when a page adds nothing new.
 */
async function pageByTime<T extends { time: number }>(
  fetchPage: (startTime: number) => Promise<T[]>,
  startTime: number,
  key: (item: T) => string,
): Promise<T[]> {
  const seen = new Map<string, T>();
  let start = startTime;
  for (let page = 0; page < MAX_PAGES; page++) {
    const batch = await fetchPage(start);
    let added = 0;
    let maxTime = start;
    for (const item of batch) {
      const k = key(item);
      if (!seen.has(k)) { seen.set(k, item); added += 1; }
      if (item.time > maxTime) maxTime = item.time;
    }
    if (added === 0) break;
    start = maxTime;
  }
  return [...seen.values()].sort((a, b) => a.time - b.time);
}

/** Every fill from startTime (ms, inclusive) to now, oldest first. */
export function fetchFills(user: string, startTime: number, fetchImpl: InfoFetch = fetch): Promise<HlFill[]> {
  return pageByTime(
    (start) => info<HlFill[]>({ type: 'userFillsByTime', user, startTime: start, aggregateByTime: true }, fetchImpl),
    startTime,
    (f) => `${f.coin}:${f.tid}`,
  );
}

/** Funding payments from startTime (ms, inclusive) to now, oldest first. */
export function fetchFunding(user: string, startTime: number, fetchImpl: InfoFetch = fetch): Promise<HlFunding[]> {
  return pageByTime(
    (start) => info<HlFunding[]>({ type: 'userFunding', user, startTime: start }, fetchImpl),
    startTime,
    (f) => `${f.hash}:${f.delta.coin}:${f.time}`,
  );
}

/** The 2000 most recent orders with their final status (HL keeps no more). */
export function fetchHistoricalOrders(user: string, fetchImpl: InfoFetch = fetch): Promise<HlHistoricalOrder[]> {
  return info<HlHistoricalOrder[]>({ type: 'historicalOrders', user }, fetchImpl);
}

/** HL_WALLET when it is a well-formed address, else null. Never logged or returned. */
export function walletFromEnv(): string | null {
  const w = process.env.HL_WALLET?.trim();
  return w && /^0x[0-9a-fA-F]{40}$/.test(w) ? w : null;
}
