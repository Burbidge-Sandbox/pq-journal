import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { buildPublicPayload } from '../../../api/_lib/publicStats';
import { buildDailyReturns, drawdownSeries, growthIndex, monthlyReturns } from '@/features/performance/metrics';
import { PublicView } from '@/features/public/PublicPage';
import { calendarFromMonthly, growthFromCurve, isPublicPath, publicDisplayName } from '@/features/public/publicView';
import type { JournalConfig, Payout, Trade } from '@/types/journal';

// The API computes the public numbers on its own (no app imports). These
// tests pin it to the journal's own math, and check the rendered page.

const config: JournalConfig = {
  name: 'x', maxScalpsPerDay: 3, maxDailyLoss: null, homeCurrency: null,
  accounts: [
    { id: 'hyperliquid', name: 'Hyperliquid', type: 'perps', startingBalance: 9999.8, archived: false },
    { id: 'nado', name: 'Nado', type: 'perps', startingBalance: 5000, archived: false },
  ],
};

function trade(p: Partial<Trade>): Trade {
  return {
    id: Math.random().toString(36), trade_date: '2026-12-15', account: 'hyperliquid', asset: 'BTC', trade_num: null,
    trade_type: 'scalp', direction: 'long', result: 'win', followed_rules: true, risk_usd: 100, pnl_usd: 0,
    notes: null, position_open: false, close_pct: null, ...p,
  };
}

const trades: Trade[] = [
  trade({ trade_date: '2026-12-15', pnl_usd: 213.47, result: 'win' }),
  trade({ trade_date: '2026-12-15', pnl_usd: -41.3, result: 'loss', asset: 'ETH', direction: 'short' }),
  trade({ trade_date: '2026-12-19', pnl_usd: -187.59, result: 'loss' }),
  trade({ trade_date: '2027-01-03', pnl_usd: 322.18, result: 'win', setup: 'Range low reclaim' }),
  trade({ trade_date: '2027-01-04', pnl_usd: 5.01, result: 'be', position_open: true }),
];
const payouts: Payout[] = [
  { id: 'd', date: '2026-12-20', amount: 1516.83, source: '', account: 'hyperliquid' },
  { id: 'w', date: '2027-01-03', amount: -800, source: '', account: 'hyperliquid' },
];
const TODAY = '2027-01-06';

describe('public stats match the journal math', () => {
  const p = buildPublicPayload(trades, payouts.map((x) => ({ date: x.date, amount: x.amount })), 9999.8, TODAY);
  const rows = buildDailyReturns(trades, payouts, config, ['hyperliquid'], TODAY);
  const index = growthIndex(rows);

  it('equity curve (rebased to 0) and drawdown', () => {
    expect(p.curve).toHaveLength(index.length);
    p.curve.forEach((pt, i) => {
      expect(pt.date).toBe(index[i].date);
      expect(pt.value).toBeCloseTo(index[i].value - 1, 5);
    });
    drawdownSeries(index).forEach((pt, i) => expect(p.drawdown[i].value).toBeCloseTo(pt.value, 5));
    expect(p.curve[0].value).toBe(0);
  });

  it('monthly returns', () => {
    const m = monthlyReturns(rows);
    expect(p.monthly.map((x) => x.month)).toEqual([...m.keys()]);
    for (const x of p.monthly) expect(x.value).toBeCloseTo(m.get(x.month)!, 5);
  });

  it('round-trips into the chart shapes', () => {
    expect(growthFromCurve(p.curve).map((x) => x.value)).toEqual(p.curve.map((x) => 1 + x.value));
    const cal = calendarFromMonthly(p.monthly);
    expect([...cal.yearly.keys()]).toEqual(['2026', '2027']);
  });

  it('the rendered public page shows % and R, never a dollar amount', () => {
    const html = renderToStaticMarkup(h(PublicView, { data: p }));
    for (const re of [/\$/, /€/, /213\.47|41\.3|187\.59|322\.18|5\.01|1,?516|9,?999|800/]) expect(html).not.toMatch(re);
    expect(html).toContain('+2.13R');          // 213.47 / 100
    expect(html).toContain('Range low reclaim');
    expect(html).toMatch(/\d+\.\d{2}%/);
    // No editing controls.
    expect(html).not.toMatch(/Add trade|>Setup<\/button|Delete|Edit|Sync Hyperliquid/);
  });
});

describe('public route helpers', () => {
  it('matches /p and /public only', () => {
    expect(isPublicPath('/p')).toBe(true);
    expect(isPublicPath('/p/')).toBe(true);
    expect(isPublicPath('/public')).toBe(true);
    expect(isPublicPath('/')).toBe(false);
    expect(isPublicPath('/pp')).toBe(false);
  });
  it('display name falls back', () => {
    expect(publicDisplayName(undefined)).toBe('Trading journal');
    expect(publicDisplayName('  Zack | Comeback  ')).toBe('Zack | Comeback');
  });
});
