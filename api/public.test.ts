import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import handler, { rateLimited } from './public.js';
import { buildPublicPayload, PUBLIC_KEYS, type PublicTradeInput } from './_lib/publicStats.js';
import { fakeBackend } from './_lib/testing/fakeBackend.js';
import type { VercelRequest, VercelResponse } from './_lib/http.js';

// The public route must never return a $ amount or the wallet. Every fixture
// amount uses distinctive digits so a leak of the raw number is caught.
const WALLET = '0xAbCdEf0123456789aBcDeF0123456789AbCdEf01';

const fullRows = [
  {
    id: 'a', user_id: 'default', account: 'hyperliquid', trade_date: '2026-12-15', asset: 'BTC', direction: 'long', result: 'win',
    risk_usd: 123.45, pnl_usd: 246.9, fees_usd: 3.71, entry_price: 98765.43, exit_price: 99876.54, stop_price: 97654.32,
    notes: `[HL funding] -$0.37 secret note ${WALLET}`, emotion: 'fomo', demons: ['bet_too_large'], chart_url: 'https://x.test/chart',
    setup: 'Range low reclaim', position_open: false, trade_type: 'scalp', followed_rules: true, hl_key: 'BTC-1', source: 'hyperliquid',
    hl_auto: { risk_usd: 123.45, stop_price: 97654.32, trade_type: 'scalp' },
  },
  {
    id: 'b', user_id: 'default', account: 'hyperliquid', trade_date: '2026-12-17', asset: 'ETH', direction: 'short', result: 'loss',
    risk_usd: 111.11, pnl_usd: -55.56, fees_usd: 2.22, entry_price: 3456.78, exit_price: 3478.9, stop_price: 3500.01,
    notes: 'tilted', emotion: 'revenge', demons: null, chart_url: null, setup: null, position_open: true,
    trade_type: 'swing', followed_rules: false, hl_key: 'ETH-2', source: 'hyperliquid', hl_auto: null,
  },
];
const START = 9876.54; // starting balance; must never appear
const DEPOSIT = 2345.67;

const LEAKS = ['123.45', '246.9', '3.71', '98765', '99876', '97654', '111.11', '55.56', '2.22', '3456', '3478', '3500',
  '9876.54', '2345.67', 'secret', 'tilted', 'fomo', 'revenge', 'bet_too_large', 'chart', 'BTC-1', WALLET, WALLET.toLowerCase(), '$'];

function walkKeys(v: unknown, out: string[] = []): string[] {
  if (Array.isArray(v)) v.forEach((x) => walkKeys(x, out));
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { out.push(k); walkKeys(x, out); }
  return out;
}

function assertClean(payload: unknown) {
  const text = JSON.stringify(payload);
  for (const leak of LEAKS) expect(text, `public payload leaked ${leak}`).not.toContain(leak);
  for (const k of walkKeys(payload)) expect(PUBLIC_KEYS.has(k), `unexpected key "${k}"`).toBe(true);
}

describe('public payload allowlist', () => {
  it('full database rows go in, only % and R come out', () => {
    const p = buildPublicPayload(fullRows as unknown as PublicTradeInput[], [{ date: '2026-12-16', amount: DEPOSIT }], START, '2026-12-18');
    assertClean(p);
    expect(p.trades).toEqual([
      { date: '2026-12-17', asset: 'ETH', side: 'short', r: -0.5, result: 'loss', setup: null, open: true },
      { date: '2026-12-15', asset: 'BTC', side: 'long', r: 2, result: 'win', setup: 'Range low reclaim', open: false },
    ]);
    expect(p.curve[0]).toEqual({ date: '2026-12-14', value: 0 }); // rebased to 0
    expect(p.totalReturn).toBeCloseTo((1 + 246.9 / START) * (1 - 55.56 / (START + 246.9 + DEPOSIT)) - 1, 6);
    expect(p).toMatchObject({ wins: 1, losses: 1, be: 0, winRate: 0.5, expectancyR: 0.75, profitFactor: 4.44, days: 4, since: '2026-12-15' });
    expect(p.monthly).toEqual([{ month: '2026-12', value: p.totalReturn }]);
  });

  it('the guard itself catches a leak (not a vacuous test)', () => {
    expect(() => assertClean({ trades: [{ pnl_usd: 246.9 }] })).toThrow();
    expect(() => assertClean({ note: WALLET })).toThrow();
  });

  it('empty journal', () => {
    const p = buildPublicPayload([], [], START, '2026-12-15');
    assertClean(p);
    expect(p).toMatchObject({ days: 0, curve: [], totalReturn: 0, winRate: null, profitFactor: null, expectancyR: null });
  });
});

// ─── Route ───────────────────────────────────────────────────────────────────

function mockRes() {
  const r = { statusCode: 200, headers: {} as Record<string, string>, body: undefined as unknown };
  const res = {
    setHeader(k: string, v: string) { r.headers[k.toLowerCase()] = v; return res; },
    status(c: number) { r.statusCode = c; return res; },
    json(b: unknown) { r.body = b; return res; },
  };
  return { res: res as unknown as VercelResponse, r };
}
const req = (query: Record<string, string> = {}, ip = '1.2.3.4') =>
  ({ method: 'GET', query, headers: { 'x-forwarded-for': ip }, socket: {} }) as unknown as VercelRequest;

describe('GET /api/public', () => {
  const be = fakeBackend();
  beforeEach(() => {
    be.trades.splice(0, be.trades.length, ...fullRows);
    be.settings.set('journal-config-v2', { accounts: [{ id: 'hyperliquid', startingBalance: START }] });
    be.settings.set('journal-payouts', [{ id: 'p', date: '2026-12-16', amount: DEPOSIT, source: '', account: 'hyperliquid' }]);
    be.settings.delete('journal-public');
    vi.stubGlobal('fetch', be.fetch);
    vi.stubEnv('SUPABASE_URL', be.db.url);
    vi.stubEnv('SUPABASE_ANON_KEY', 'test');
    vi.stubEnv('HL_WALLET', WALLET);
    vi.stubEnv('PUBLIC_PAGE', 'true');
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

  it('is off unless PUBLIC_PAGE=true', async () => {
    vi.stubEnv('PUBLIC_PAGE', '');
    const { res, r } = mockRes();
    await handler(req(), res);
    expect(r.statusCode).toBe(404);
  });

  it('serves the allowlisted payload, cached at the edge for 5 minutes', async () => {
    const { res, r } = mockRes();
    await handler(req({}, '10.0.0.1'), res);
    expect(r.statusCode).toBe(200);
    expect(r.headers['cache-control']).toContain('s-maxage=300');
    assertClean(r.body);
    expect((r.body as { trades: unknown[] }).trades).toHaveLength(2);
  });

  it('Setup can hide it without a redeploy', async () => {
    be.settings.set('journal-public', { enabled: false });
    const { res, r } = mockRes();
    await handler(req({}, '10.0.0.2'), res);
    expect(r.statusCode).toBe(404);
  });

  it('status needs the journal password', async () => {
    const { res, r } = mockRes();
    await handler(req({ status: '1' }, '10.0.0.3'), res);
    expect(r.statusCode).toBe(401);
  });

  it('rate limits one IP', () => {
    const now = 1_000_000;
    let limited = false;
    for (let i = 0; i < 61; i++) limited = rateLimited('9.9.9.9', now);
    expect(limited).toBe(true);
    expect(rateLimited('9.9.9.9', now + 60_001)).toBe(false);
  });
});
