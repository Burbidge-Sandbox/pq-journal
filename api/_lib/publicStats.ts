/**
 * The public page's numbers: only what share mode shows (% and R), built from
 * an explicit allowlist. No $ amount, balance, deposit, risk, fee, price,
 * note, emotion, demon, chart link or wallet can reach the output, because
 * every output object is constructed field by field below.
 *
 * Self-contained (no imports) so the API can run it without the app's path
 * aliases. The time-weighted return math mirrors buildDailyReturns /
 * growthIndex / drawdownSeries / monthlyReturns in
 * src/features/performance/metrics.ts; src/features/public/publicStats.test.ts
 * checks the two agree.
 */

export interface PublicTradeInput {
  trade_date: string;
  asset: string;
  direction: string;
  result: string;
  risk_usd: number | string;
  pnl_usd: number | string;
  setup?: string | null;
  position_open: boolean | null;
}

export interface CashFlowInput { date: string; amount: number }

export interface PublicPoint { date: string; value: number }   // value: fraction, 0.05 = 5%

export interface PublicTrade {
  date: string;
  asset: string;
  side: 'long' | 'short';
  r: number | null;
  result: 'win' | 'loss' | 'be';
  setup: string | null;
  open: boolean;
}

export interface PublicPayload {
  asOf: string;
  since: string | null;
  days: number;
  totalReturn: number;
  maxDrawdown: number;
  winRate: number | null;
  wins: number;
  losses: number;
  be: number;
  /** null with wins and no losses means "no losses yet". */
  profitFactor: number | null;
  expectancyR: number | null;
  tradesWithRisk: number;
  /** Equity curve as cumulative return, rebased to 0 on the day before the first trade. */
  curve: PublicPoint[];
  drawdown: PublicPoint[];
  monthly: Array<{ month: string; value: number }>;
  trades: PublicTrade[];
}

/** Every key the payload may contain, at any depth. Tests fail on anything else. */
export const PUBLIC_KEYS = new Set([
  'asOf', 'since', 'days', 'totalReturn', 'maxDrawdown', 'winRate', 'wins', 'losses', 'be', 'profitFactor',
  'expectancyR', 'tradesWithRisk', 'curve', 'drawdown', 'monthly', 'trades',
  'date', 'value', 'month', 'asset', 'side', 'r', 'result', 'setup', 'open',
]);

function addDays(iso: string, delta: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + delta)).toISOString().slice(0, 10);
}

const num = (v: number | string | null | undefined) => (v == null ? 0 : Number(v) || 0);
const pct = (x: number) => Math.round(x * 1e6) / 1e6;

/** Daily returns for one account: same rule as buildDailyReturns. */
export function dailyReturns(
  trades: readonly PublicTradeInput[],
  cash: readonly CashFlowInput[],
  startingBalance: number,
  to: string,
): Array<{ date: string; ret: number }> {
  const byDay = new Map<string, { pnl: number; cash: number }>();
  const bucket = (d: string) => {
    let b = byDay.get(d);
    if (!b) { b = { pnl: 0, cash: 0 }; byDay.set(d, b); }
    return b;
  };
  for (const t of trades) bucket(t.trade_date).pnl += num(t.pnl_usd);
  for (const c of cash) bucket(c.date).cash += c.amount;
  const dates = [...byDay.keys()].sort();
  if (dates.length === 0) return [];

  let equity = startingBalance;
  const out: Array<{ date: string; ret: number }> = [];
  const end = to > dates[dates.length - 1] ? to : dates[dates.length - 1];
  for (let d = dates[0]; d <= end; d = addDays(d, 1)) {
    const b = byDay.get(d);
    const pnl = b?.pnl ?? 0;
    const flow = b?.cash ?? 0;
    const capital = equity + Math.max(flow, 0);
    out.push({ date: d, ret: capital > 0 ? pnl / capital : 0 });
    equity = equity + pnl + flow;
  }
  return out;
}

export function buildPublicPayload(
  trades: readonly PublicTradeInput[],
  cash: readonly CashFlowInput[],
  startingBalance: number,
  today: string,
): PublicPayload {
  const rows = dailyReturns(trades, cash, startingBalance, today);

  const curve: PublicPoint[] = [];
  const drawdown: PublicPoint[] = [];
  if (rows.length) {
    let v = 1, peak = 1;
    curve.push({ date: addDays(rows[0].date, -1), value: 0 });
    drawdown.push({ date: addDays(rows[0].date, -1), value: 0 });
    for (const r of rows) {
      v *= 1 + r.ret;
      if (v > peak) peak = v;
      curve.push({ date: r.date, value: pct(v - 1) });
      drawdown.push({ date: r.date, value: pct(peak > 0 ? v / peak - 1 : 0) });
    }
  }

  const monthAcc = new Map<string, number>();
  for (const r of rows) {
    const k = r.date.slice(0, 7);
    monthAcc.set(k, (1 + (monthAcc.get(k) ?? 0)) * (1 + r.ret) - 1);
  }

  let wins = 0, losses = 0, be = 0, grossWin = 0, grossLoss = 0;
  const rs: number[] = [];
  const log: PublicTrade[] = [];
  for (const t of trades) {
    const pnl = num(t.pnl_usd);
    const risk = num(t.risk_usd);
    const result = t.result === 'win' || t.result === 'loss' ? t.result : 'be';
    if (result === 'win') wins += 1; else if (result === 'loss') losses += 1; else be += 1;
    if (pnl > 0) grossWin += pnl; else if (pnl < 0) grossLoss -= pnl;
    const r = risk > 0 ? Math.round((pnl / risk) * 100) / 100 : null;
    if (r != null) rs.push(pnl / risk);
    log.push({
      date: t.trade_date,
      asset: t.asset,
      side: t.direction === 'short' ? 'short' : 'long',
      r,
      result,
      setup: t.setup?.trim() ? t.setup.trim() : null,
      open: t.position_open === true,
    });
  }
  log.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));

  return {
    asOf: today,
    since: rows[0]?.date ?? null,
    days: rows.length,
    totalReturn: curve.length ? curve[curve.length - 1].value : 0,
    maxDrawdown: drawdown.length ? Math.min(0, ...drawdown.map((p) => p.value)) : 0,
    winRate: wins + losses > 0 ? pct(wins / (wins + losses)) : null,
    wins, losses, be,
    profitFactor: grossLoss > 0 ? Math.round((grossWin / grossLoss) * 100) / 100 : null,
    expectancyR: rs.length ? Math.round((rs.reduce((s, x) => s + x, 0) / rs.length) * 100) / 100 : null,
    tradesWithRisk: rs.length,
    curve,
    drawdown,
    monthly: [...monthAcc.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([month, value]) => ({ month, value: pct(value) })),
    trades: log,
  };
}
