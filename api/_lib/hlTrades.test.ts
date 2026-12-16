import { describe, expect, it } from 'vitest';
import type { HlFill, HlFunding, HlHistoricalOrder } from './hyperliquid.js';
import {
  denverDate,
  denverMidnight,
  findEntryStop,
  fundingFor,
  groupFills,
  mergeImported,
  mergeNotes,
  resultFor,
  toImportedRow,
  type StoredRow,
} from './hlTrades.js';

// Fixture fills: no live calls. T0 is 2026-12-15 10:00 Denver (17:00 UTC).
const T0 = Date.UTC(2026, 11, 15, 17, 0, 0);
const MIN = 60_000;
let nextTid = 1000;

function fill(p: { coin?: string; side: 'A' | 'B'; px: number; sz: number; start: number; t: number; pnl?: number; fee?: number; tid?: number }): HlFill {
  return {
    coin: p.coin ?? 'BTC',
    px: String(p.px),
    sz: String(p.sz),
    side: p.side,
    time: T0 + p.t * MIN,
    startPosition: String(p.start),
    dir: '',
    closedPnl: String(p.pnl ?? 0),
    fee: String(p.fee ?? 0),
    tid: p.tid ?? nextTid++,
    oid: 1,
    hash: '0x0',
  };
}

describe('groupFills', () => {
  it('simple open and close', () => {
    const { trades, ignoredFills } = groupFills([
      fill({ side: 'B', px: 100, sz: 2, start: 0, t: 0, fee: 0.1, tid: 1 }),
      fill({ side: 'A', px: 110, sz: 2, start: 2, t: 30, pnl: 20, fee: 0.11 }),
    ]);
    expect(ignoredFills).toBe(0);
    expect(trades).toHaveLength(1);
    const t = trades[0];
    expect(t).toMatchObject({ hlKey: 'BTC-1', direction: 'long', open: false, entryPrice: 100, exitPrice: 110, openedQty: 2, closedQty: 2, maxSize: 2 });
    expect(t.closedPnl).toBeCloseTo(20);
    expect(t.fees).toBeCloseTo(0.21);
  });

  it('scale-in averages the entry by size', () => {
    const { trades } = groupFills([
      fill({ side: 'A', px: 100, sz: 1, start: 0, t: 0, tid: 7 }),
      fill({ side: 'A', px: 106, sz: 2, start: -1, t: 5 }),
      fill({ side: 'B', px: 95, sz: 3, start: -3, t: 60, pnl: 24 }),
    ]);
    expect(trades).toHaveLength(1);
    expect(trades[0]).toMatchObject({ hlKey: 'BTC-7', direction: 'short', open: false, maxSize: 3, exitPrice: 95 });
    expect(trades[0].entryPrice).toBeCloseTo(104); // (100 + 212) / 3
  });

  it('partial close keeps the trade open with realized P&L so far', () => {
    const { trades } = groupFills([
      fill({ side: 'B', px: 100, sz: 4, start: 0, t: 0 }),
      fill({ side: 'A', px: 120, sz: 1, start: 4, t: 10, pnl: 20, fee: 0.05 }),
    ]);
    expect(trades).toHaveLength(1);
    expect(trades[0]).toMatchObject({ open: true, closedQty: 1, maxSize: 4, exitPrice: 120 });
    const row = toImportedRow(trades[0], { defaultRisk: 100, stop: null, funding: 0 });
    expect(row.position_open).toBe(true);
    expect(row.close_pct).toBe(25);
    expect(row.pnl_usd).toBeCloseTo(19.95);
  });

  it('a flip closes one trade and opens the next, splitting the fill', () => {
    const { trades } = groupFills([
      fill({ side: 'B', px: 100, sz: 1, start: 0, t: 0, tid: 1 }),
      // Sell 3 at 90: 1 closes the long (pnl -10), 2 open a short. Fee 0.3 splits 0.1 / 0.2.
      fill({ side: 'A', px: 90, sz: 3, start: 1, t: 10, pnl: -10, fee: 0.3, tid: 2 }),
      fill({ side: 'B', px: 80, sz: 2, start: -2, t: 20, pnl: 20, fee: 0.2 }),
    ]);
    expect(trades.map((t) => t.hlKey)).toEqual(['BTC-1', 'BTC-2']);
    const [long, short] = trades;
    expect(long).toMatchObject({ direction: 'long', open: false, exitPrice: 90, closedQty: 1 });
    expect(long.closedPnl).toBeCloseTo(-10);
    expect(long.fees).toBeCloseTo(0.1);
    expect(short).toMatchObject({ direction: 'short', open: false, entryPrice: 90, exitPrice: 80, openedQty: 2, maxSize: 2 });
    expect(short.closedPnl).toBeCloseTo(20);
    expect(short.fees).toBeCloseTo(0.4);
  });

  it('a still-open trade is returned open with no exit', () => {
    const { trades } = groupFills([fill({ coin: 'ETH', side: 'B', px: 3000, sz: 0.5, start: 0, t: 0, fee: 0.4, tid: 9 })]);
    expect(trades[0]).toMatchObject({ hlKey: 'ETH-9', open: true, exitPrice: null, closedQty: 0 });
    const row = toImportedRow(trades[0], { defaultRisk: 100, stop: null, funding: 0 });
    expect(row).toMatchObject({ position_open: true, close_pct: null, exit_price: null, result: 'be' });
    expect(row.pnl_usd).toBeCloseTo(-0.4);
  });

  it('keeps coins apart and ignores spot fills and positions opened before the window', () => {
    const { trades, ignoredFills } = groupFills([
      fill({ coin: 'SOL', side: 'A', px: 200, sz: 5, start: 5, t: 0 }),          // closes a pre-window long
      fill({ coin: '@107', side: 'B', px: 1, sz: 10, start: 0, t: 1 }),           // spot
      fill({ coin: 'BTC', side: 'B', px: 100, sz: 1, start: 0, t: 2 }),
      fill({ coin: 'ETH', side: 'A', px: 3000, sz: 1, start: 0, t: 3 }),
      fill({ coin: 'BTC', side: 'A', px: 101, sz: 1, start: 1, t: 4, pnl: 1 }),
    ]);
    expect(ignoredFills).toBe(1);
    expect(trades.map((t) => [t.coin, t.open])).toEqual([['BTC', false], ['ETH', true]]);
  });
});

describe('pnl, fees and result', () => {
  const closed = groupFills([
    fill({ side: 'B', px: 100, sz: 10, start: 0, t: 0, fee: 0.5, tid: 1 }),
    fill({ side: 'A', px: 104, sz: 10, start: 10, t: 90, pnl: 40, fee: 0.52 }),
  ]).trades[0];

  it('pnl_usd is closedPnl minus every fee, fees in fees_usd', () => {
    const row = toImportedRow(closed, { defaultRisk: 100, stop: null, funding: -1.234 });
    expect(row.pnl_usd).toBeCloseTo(38.98);
    expect(row.fees_usd).toBeCloseTo(1.02);
    expect(row).toMatchObject({ entry_price: 100, exit_price: 104, risk_usd: 100, result: 'win', source: 'hyperliquid', hl_key: 'BTC-1', account: 'hyperliquid' });
    // Funding goes in notes, not P&L.
    expect(row.notes).toBe('[HL funding] -$1.23 (not in P&L)');
  });

  it('risk comes from the entry stop when there is one', () => {
    const row = toImportedRow(closed, { defaultRisk: 100, stop: 98, funding: 0 });
    expect(row.risk_usd).toBe(20); // |100 - 98| × 10
    expect(row.stop_price).toBe(98);
  });

  it('be under 0.1R', () => {
    expect(resultFor(9.99, 100)).toBe('be');
    expect(resultFor(-9.99, 100)).toBe('be');
    expect(resultFor(10, 100)).toBe('win');
    expect(resultFor(-10, 100)).toBe('loss');
  });

  it('trade_date is the close date in Denver', () => {
    // 2026-12-16 03:00 UTC is still the 15th in Denver.
    expect(denverDate(Date.UTC(2026, 11, 16, 3, 0))).toBe('2026-12-15');
    expect(denverDate(Date.UTC(2026, 11, 16, 8, 0))).toBe('2026-12-16');
    expect(denverMidnight('2026-12-15')).toBe(Date.UTC(2026, 11, 15, 7, 0));
    expect(denverMidnight('2027-07-01')).toBe(Date.UTC(2027, 6, 1, 6, 0)); // daylight time
  });

  it('funding sums only this coin while the trade was open', () => {
    const f = (coin: string, t: number, usdc: string): HlFunding => ({ time: T0 + t * MIN, hash: '0x', delta: { type: 'funding', coin, usdc } });
    expect(fundingFor(closed, [f('BTC', -1, '-5'), f('BTC', 60, '-0.4'), f('ETH', 60, '9'), f('BTC', 91, '-7')], T0 + 999 * MIN)).toBeCloseTo(-0.4);
  });
});

describe('findEntryStop', () => {
  const long = groupFills([fill({ side: 'B', px: 100, sz: 1, start: 0, t: 10 })]).trades[0];
  const order = (p: Partial<HlHistoricalOrder['order']> & { status?: string; statusAt?: number }): HlHistoricalOrder => ({
    order: {
      coin: 'BTC', side: 'A', oid: 1, timestamp: T0 + 9 * MIN, isTrigger: true, triggerPx: '95',
      orderType: 'Stop Market', reduceOnly: true, isPositionTpsl: false, ...p,
    },
    status: p.status ?? 'open',
    statusTimestamp: p.statusAt ?? T0 + 20 * MIN,
  });

  it('uses a reduce-only stop that existed at entry', () => {
    expect(findEntryStop(long, [order({})])).toBe(95);
  });
  it('ignores take-profits, wrong-side prices, other coins and stops canceled before entry', () => {
    expect(findEntryStop(long, [
      order({ orderType: 'Take Profit Market', triggerPx: '110' }),
      order({ triggerPx: '105' }),
      order({ coin: 'ETH' }),
      order({ status: 'canceled', statusAt: T0 + 9.5 * MIN }),
      order({ reduceOnly: false }),
      order({ timestamp: T0 + 30 * MIN }),
    ])).toBeNull();
  });
});

describe('re-sync merge', () => {
  const t = groupFills([
    fill({ side: 'B', px: 100, sz: 10, start: 0, t: 0, tid: 1 }),
    fill({ side: 'A', px: 104, sz: 5, start: 10, t: 30, pnl: 20 }),
  ]).trades[0];
  const firstImport = toImportedRow(t, { defaultRisk: 100, stop: null, funding: 0 });
  const stored = (over: Partial<StoredRow> = {}): StoredRow => ({ id: 'x', ...firstImport, ...over });

  it('nothing changed → no patch (dedupe on hl_key)', () => {
    expect(mergeImported(stored(), firstImport)).toBeNull();
  });

  it('the close updates the open row in place', () => {
    const closedNow = toImportedRow(groupFills([
      fill({ side: 'B', px: 100, sz: 10, start: 0, t: 0, tid: 1 }),
      fill({ side: 'A', px: 104, sz: 5, start: 10, t: 30, pnl: 20 }),
      fill({ side: 'A', px: 108, sz: 5, start: 5, t: 60, pnl: 40 }),
    ]).trades[0], { defaultRisk: 100, stop: null, funding: -2 });
    expect(mergeImported(stored(), closedNow)).toEqual({
      pnl_usd: 60, exit_price: 106, position_open: false, close_pct: null, notes: '[HL funding] -$2.00 (not in P&L)',
    });
  });

  it('manual edits survive a re-sync', () => {
    const edited = stored({
      risk_usd: 40, trade_type: 'swing', stop_price: 96,
      notes: 'Chased the breakout.\n[HL funding] +$0.00 (not in P&L)',
    });
    const next = toImportedRow(t, { defaultRisk: 100, stop: 97, funding: 1.5 });
    const patch = mergeImported(edited, next)!;
    expect(patch).not.toHaveProperty('risk_usd');
    expect(patch).not.toHaveProperty('trade_type');
    expect(patch).not.toHaveProperty('stop_price');
    // setup / emotion / demons / followed_rules are never in a patch.
    for (const k of ['setup', 'emotion', 'demons', 'followed_rules', 'chart_url', 'account']) expect(patch).not.toHaveProperty(k);
    expect(patch.notes).toBe('Chased the breakout.\n[HL funding] +$1.50 (not in P&L)');
    // Result is judged against your risk: 20 / 40 = 0.5R.
    expect(edited.result).toBe('win');
    // The snapshot keeps the importer's last values, so the edit still reads as an edit next time.
    const again = mergeImported({ ...edited, ...patch } as StoredRow, next);
    expect(again).toBeNull();
  });

  it('unedited risk follows a newly found stop', () => {
    const next = toImportedRow(t, { defaultRisk: 100, stop: 98, funding: 0 });
    expect(mergeImported(stored(), next)).toMatchObject({ risk_usd: 20, stop_price: 98, hl_auto: { risk_usd: 20, stop_price: 98, trade_type: 'scalp' } });
  });

  it('notes: a deleted funding line stays deleted', () => {
    expect(mergeNotes('my words only', '[HL funding] +$1.00 (not in P&L)')).toBe('my words only');
    expect(mergeNotes(null, '[HL funding] +$1.00 (not in P&L)')).toBe('[HL funding] +$1.00 (not in P&L)');
  });
});
