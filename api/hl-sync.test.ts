import { describe, expect, it } from 'vitest';
import { runSync, syncEnv, syncStartTime, AUTO_SYNC_MIN_MS, SYNC_STATE_KEY, type SyncState } from './hl-sync.js';
import { fakeBackend } from './_lib/testing/fakeBackend.js';
import type { HlFill, HlHistoricalOrder } from './_lib/hyperliquid.js';

// End to end against fixtures: a fake Hyperliquid and a fake Supabase.
const WALLET = '0x1111111111111111111111111111111111111111';
const env = { defaultRisk: 100, startDate: '2026-12-15', startingBalance: 9999.8 };
const T0 = Date.UTC(2026, 11, 15, 17, 0); // 10:00 Denver
const MIN = 60_000;

function fill(coin: string, side: 'A' | 'B', px: number, sz: number, start: number, min: number, tid: number, pnl = 0, fee = 0): HlFill {
  return { coin, side, px: String(px), sz: String(sz), startPosition: String(start), time: T0 + min * MIN, tid, closedPnl: String(pnl), fee: String(fee), dir: '', oid: tid, hash: `0x${tid}` };
}

const stop: HlHistoricalOrder = {
  order: { coin: 'ETH', side: 'A', oid: 9, timestamp: T0 + 20 * MIN, isTrigger: true, triggerPx: '2900', orderType: 'Stop Market', reduceOnly: true, isPositionTpsl: false },
  status: 'open',
  statusTimestamp: T0 + 20 * MIN,
};

describe('hl sync (fixtures)', () => {
  it('imports, dedupes, updates open trades in place and keeps manual edits', async () => {
    const be = fakeBackend({
      pageSize: 2, // forces paging
      fills: [
        fill('BTC', 'B', 100_000, 0.01, 0, -700, 1),            // before 2026-12-15 Denver: ignored
        fill('BTC', 'B', 100_000, 0.02, 0, 0, 10, 0, 0.9),
        fill('BTC', 'A', 101_000, 0.02, 0.02, 45, 11, 20, 0.91),
        fill('ETH', 'B', 3000, 1, 0, 20, 20, 0, 1.35),           // still open after sync 1
      ],
      orders: [stop],
      funding: [{ time: T0 + 60 * MIN, hash: '0xf', delta: { type: 'funding', coin: 'ETH', usdc: '-0.5' } }],
    });

    const first = await runSync({ db: be.db, wallet: WALLET, env, mode: 'manual', now: T0 + 90 * MIN, fetchImpl: be.fetch });
    expect(first).toEqual({ ok: true, inserted: 2, updated: 0, unchanged: 0, open: 1, ignoredFills: 0, accountCreated: true });
    // Counts only: the wallet is never in the response.
    expect(JSON.stringify(first)).not.toContain(WALLET);

    const btc = be.trades.find((t) => t.hl_key === 'BTC-10')!;
    expect(btc).toMatchObject({
      account: 'hyperliquid', asset: 'BTC', direction: 'long', trade_date: '2026-12-15', trade_type: 'scalp',
      entry_price: 100_000, exit_price: 101_000, risk_usd: 100, result: 'win', position_open: false, source: 'hyperliquid',
      setup: null, emotion: null, demons: null,
    });
    expect(btc.pnl_usd).toBeCloseTo(18.19);
    expect(btc.fees_usd).toBeCloseTo(1.81);

    const eth = be.trades.find((t) => t.hl_key === 'ETH-20')!;
    expect(eth).toMatchObject({ position_open: true, exit_price: null, stop_price: 2900, risk_usd: 100, notes: '[HL funding] -$0.50 (not in P&L)' });

    // The account was created with the starting balance, and the cursor resumes at the open trade.
    const cfg = be.settings.get('journal-config-v2') as { accounts: Array<Record<string, unknown>> };
    expect(cfg.accounts).toEqual([{ id: 'hyperliquid', name: 'Hyperliquid', type: 'perps', startingBalance: 9999.8, archived: false }]);
    const state = be.settings.get(SYNC_STATE_KEY) as SyncState;
    expect(state.resumeFrom).toBe(T0 + 20 * MIN);

    // Zack fills in the journal fields and edits the risk.
    Object.assign(eth, { setup: 'Range low reclaim', emotion: 'calm', demons: ['entered_too_soon'], followed_rules: false, risk_usd: 50, notes: `Good entry.\n${eth.notes}` });

    // ETH closes; sync again (manual, so no throttle).
    be.hl.fills.push(fill('ETH', 'A', 3060, 1, 1, 200, 21, 60, 1.38));
    const second = await runSync({ db: be.db, wallet: WALLET, env, mode: 'manual', now: T0 + 210 * MIN, fetchImpl: be.fetch });
    expect(second).toMatchObject({ inserted: 0, updated: 1, open: 0, accountCreated: false });
    expect(be.trades).toHaveLength(2); // no duplicates

    expect(eth).toMatchObject({
      position_open: false, exit_price: 3060, result: 'win',
      setup: 'Range low reclaim', emotion: 'calm', demons: ['entered_too_soon'], followed_rules: false, risk_usd: 50,
      notes: 'Good entry.\n[HL funding] -$0.50 (not in P&L)',
    });
    expect(eth.pnl_usd).toBeCloseTo(57.27);

    // Third run: nothing new, nothing written, no duplicates.
    const third = await runSync({ db: be.db, wallet: WALLET, env, mode: 'manual', now: T0 + 300 * MIN, fetchImpl: be.fetch });
    expect(third).toMatchObject({ inserted: 0, updated: 0 });
    expect(be.trades).toHaveLength(2);

    // The wallet only ever went to Hyperliquid.
    expect(be.hlRequests.every((r) => r.user === WALLET)).toBe(true);
    expect(JSON.stringify([...be.settings.values(), ...be.trades])).not.toContain(WALLET);
  });

  it('auto sync is throttled to once every 5 minutes', async () => {
    const be = fakeBackend();
    be.settings.set(SYNC_STATE_KEY, { lastFillTime: null, resumeFrom: null, lastSyncAt: T0 });
    const r = await runSync({ db: be.db, wallet: WALLET, env, mode: 'auto', now: T0 + AUTO_SYNC_MIN_MS - 1, fetchImpl: be.fetch });
    expect(r.skipped).toBe('throttled');
    expect(be.hlRequests).toHaveLength(0);
    const later = await runSync({ db: be.db, wallet: WALLET, env, mode: 'auto', now: T0 + AUTO_SYNC_MIN_MS, fetchImpl: be.fetch });
    expect(later.skipped).toBeUndefined();
  });

  it('keeps an existing journal config and only adds the account', async () => {
    const be = fakeBackend();
    be.settings.set('journal-config-v2', { name: 'Comeback', accounts: [{ id: 'nado', name: 'Nado', type: 'perps', startingBalance: 5, archived: false }], homeCurrency: null });
    await runSync({ db: be.db, wallet: WALLET, env, mode: 'manual', now: T0, fetchImpl: be.fetch });
    const cfg = be.settings.get('journal-config-v2') as { name: string; accounts: Array<{ id: string }> };
    expect(cfg.name).toBe('Comeback');
    expect(cfg.accounts.map((a) => a.id)).toEqual(['nado', 'hyperliquid']);
  });

  it('start time: never before HL_START_DATE, resumes at the oldest open trade', () => {
    expect(syncStartTime(null, 500)).toBe(500);
    expect(syncStartTime({ lastFillTime: 900, resumeFrom: null, lastSyncAt: 1 }, 500)).toBe(901);
    expect(syncStartTime({ lastFillTime: 900, resumeFrom: 700, lastSyncAt: 1 }, 500)).toBe(700);
    expect(syncStartTime({ lastFillTime: 100, resumeFrom: null, lastSyncAt: 1 }, 500)).toBe(500);
  });

  it('env defaults: 1% of $10K risk, start 2026-12-15', () => {
    expect(syncEnv({})).toEqual({ defaultRisk: 100, startDate: '2026-12-15', startingBalance: 9999.8 });
    expect(syncEnv({ HL_DEFAULT_RISK_USD: '150', HL_START_DATE: '2027-01-02', HL_START_BALANCE: '20000' }))
      .toEqual({ defaultRisk: 150, startDate: '2027-01-02', startingBalance: 20000 });
  });
});
