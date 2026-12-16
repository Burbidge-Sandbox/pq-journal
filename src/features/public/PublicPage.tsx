import { useEffect, useMemo, useState } from 'react';
import { getPublicPayload, type PublicPayload } from '@/lib/api/publicPage';
import { ShareModeContext } from '@/features/share-mode/context';
import { GrowthChart } from '@/features/performance/GrowthChart';
import { MonthlyReturns } from '@/features/performance/MonthlyReturns';
import { ReturnBars } from '@/features/performance/ReturnBars';
import { Section, Stat, StatRow, SubHeading } from '@/ui/primitives';
import { toneOf } from '@/ui/classes';
import { fmtPct, fmtR, fmtRatio, pnlColor } from '@/lib/format';
import { calendarFromMonthly, growthFromCurve, publicDisplayName } from '@/features/public/publicView';

// Read-only public view at /p. Built only from /api/public, which carries
// % and R and never a dollar amount, so share mode is forced on as a second
// line of defence and nothing on this page can switch it off or edit anything.

const FORCED_SHARE = { shareMode: true, toggleShareMode: () => {} };
const NAME = publicDisplayName(import.meta.env.PQ_PUBLIC_DISPLAY_NAME);

type State = { kind: 'loading' } | { kind: 'off' } | { kind: 'error'; message: string } | { kind: 'ready'; data: PublicPayload };

function fmtDay(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

export function PublicPage() {
  const [state, setState] = useState<State>({ kind: 'loading' });

  useEffect(() => {
    document.title = NAME;
    let cancelled = false;
    getPublicPayload()
      .then((data) => { if (!cancelled) setState(data ? { kind: 'ready', data } : { kind: 'off' }); })
      .catch((e: unknown) => { if (!cancelled) setState({ kind: 'error', message: e instanceof Error ? e.message : 'Unavailable' }); });
    return () => { cancelled = true; };
  }, []);

  return (
    <ShareModeContext.Provider value={FORCED_SHARE}>
      <div className="min-h-dvh bg-bg text-fg">
        <header className="border-b border-rule">
          <div className="max-w-[1100px] mx-auto px-4 sm:px-6 py-3 flex items-baseline justify-between gap-4">
            <h1 className="min-w-0 truncate text-[14px] font-bold tracking-[-0.01em]">{NAME}</h1>
            <span className="shrink-0 text-fg-3">Public journal · % and R only</span>
          </div>
        </header>
        <main className="max-w-[1100px] mx-auto px-4 sm:px-6 pt-6 pb-12">
          {state.kind === 'loading' && <p className="text-fg-3">Loading…</p>}
          {state.kind === 'off' && <p className="text-fg-3">This journal isn't public right now.</p>}
          {state.kind === 'error' && <p role="alert" className="text-down">{state.message}</p>}
          {state.kind === 'ready' && <PublicView data={state.data} />}
        </main>
      </div>
    </ShareModeContext.Provider>
  );
}

export function PublicView({ data }: { data: PublicPayload }) {
  const index = useMemo(() => growthFromCurve(data.curve), [data.curve]);
  const cal = useMemo(() => calendarFromMonthly(data.monthly), [data.monthly]);
  const [logScale, setLogScale] = useState(false);
  const empty = data.trades.length === 0;
  const pf = data.profitFactor != null ? fmtRatio(data.profitFactor) : data.wins > 0 ? 'No losses' : '—';

  return (
    <div className="space-y-10">
      <Section
        title="Performance"
        description={data.since ? `Hyperliquid perps since ${fmtDay(data.since)}, ${data.days} day${data.days === 1 ? '' : 's'}. Updated ${fmtDay(data.asOf)}.` : 'No trades yet.'}
      >
        <StatRow cols={6}>
          <Stat label="Total return" value={fmtPct(data.totalReturn, { signed: true })} tone={toneOf(data.totalReturn)} sub="Time-weighted" />
          <Stat label="Max drawdown" value={fmtPct(data.maxDrawdown)} tone={data.maxDrawdown < 0 ? 'down' : undefined} sub="From peak" />
          <Stat label="Win rate" value={data.winRate != null ? fmtPct(data.winRate, { decimals: 1 }) : '—'} dim={data.winRate == null} sub={`${data.wins}W ${data.losses}L ${data.be}BE`} />
          <Stat label="Profit factor" value={pf} dim={empty} sub="Gross win / gross loss" />
          <Stat
            label="Expectancy"
            value={data.expectancyR != null ? fmtR(data.expectancyR) : '—'}
            tone={data.expectancyR != null ? toneOf(data.expectancyR) : undefined}
            dim={data.expectancyR == null}
            sub="Avg R per trade"
          />
          <Stat label="Trades" value={String(data.trades.length)} dim={empty} sub={`${data.trades.filter((t) => t.open).length} open`} />
        </StatRow>

        {!empty && (
          <>
            <div className="mt-8">
              <GrowthChart
                index={index}
                drawdown={data.drawdown}
                rows={[]}
                benches={{}}
                logScale={logScale}
                onToggleLog={() => setLogScale((v) => !v)}
                totalReturn={data.totalReturn}
                maxDrawdown={data.maxDrawdown}
              />
            </div>
            <div className="mt-8 grid grid-cols-1 xl:grid-cols-[3fr_2fr] gap-10 items-start">
              <MonthlyReturns monthly={cal.monthly} yearly={cal.yearly} bench={{}} best={cal.best} worst={cal.worst} today={data.asOf} />
              <ReturnBars monthly={cal.monthly} yearly={cal.yearly} bench={{}} />
            </div>
          </>
        )}
      </Section>

      <Section title="Trades" description="Every trade, imported from the exchange. Result in R (multiples of the risk taken).">
        <PublicTradeTable trades={data.trades} />
      </Section>

      <p className="text-[12px] text-fg-3 max-w-[760px]">
        Time-weighted daily returns on realized P&amp;L, net of fees. Deposits and withdrawals never count as gains or losses.
        Dollar amounts are never published here.
      </p>
    </div>
  );
}

export function PublicTradeTable({ trades }: { trades: PublicPayload['trades'] }) {
  if (trades.length === 0) return <p className="text-fg-3">No trades yet.</p>;
  const th = 'py-2 pr-4 last:pr-0 font-normal text-fg-3 border-b border-rule-2 whitespace-nowrap text-left';
  const td = 'py-2 pr-4 last:pr-0 border-b border-rule whitespace-nowrap';
  return (
    <div>
      <SubHeading aside={`${trades.length} trades`}>Trade log</SubHeading>
      <div className="relative overflow-x-auto pin-first">
        <table className="w-full">
          <thead>
            <tr>
              <th className={th}>Date</th>
              <th className={th}>Asset</th>
              <th className={th}>Side</th>
              <th className={`${th} text-right`}>Result</th>
              <th className={th}>Setup</th>
            </tr>
          </thead>
          <tbody>
            {trades.map((t, i) => (
              <tr key={`${t.date}-${t.asset}-${i}`}>
                <td className={`${td} text-fg-2`}>{t.date}</td>
                <td className={td}>{t.asset}</td>
                <td className={`${td} text-fg-2 capitalize`}>{t.side}</td>
                <td className={`${td} text-right ${t.r != null ? pnlColor(t.r) : 'text-fg-3'}`}>
                  {t.open ? <span className="text-fg-3">Open{t.r != null ? ` · ${fmtR(t.r)}` : ''}</span> : t.r != null ? fmtR(t.r) : t.result.toUpperCase()}
                </td>
                <td className={`${td} text-fg-2`}>{t.setup ?? <span className="text-fg-3">—</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
