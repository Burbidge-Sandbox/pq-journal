import { fmtPct, pnlColor } from '@/lib/format';
import { BENCHMARK_LABELS, type BenchmarkKey } from '@/features/performance/useBenchmarks';
import { SubHeading } from '@/ui/primitives';

interface Props {
  monthly: Map<string, number>;   // "YYYY-MM" → return
  yearly: Map<string, number>;    // "YYYY" → return
  bench: Partial<Record<BenchmarkKey, { monthly: Map<string, number>; yearly: Map<string, number> }>>;
  best: { key: string; ret: number } | null;
  worst: { key: string; ret: number } | null;
  today: string;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const BENCH_ORDER: BenchmarkKey[] = ['btc', 'spx'];

function monthLabel(key: string): string {
  const [y, m] = key.split('-').map(Number);
  return `${MONTHS[m - 1]} ${y}`;
}

/**
 * Neutral heat: the cell gets lighter grey as the move gets bigger (saturating
 * at ±20%). Direction is carried by the number's colour and sign, never by a
 * red or green fill.
 */
function cellBg(r: number): string {
  const a = 0.03 + Math.min(1, Math.abs(r) / 0.2) * 0.13;
  return `rgba(255, 255, 255, ${a.toFixed(3)})`;
}

export function MonthlyReturns({ monthly, yearly, bench, best, worst, today }: Props) {
  const years = [...yearly.keys()].sort().reverse();
  const currentYear = today.slice(0, 4);
  const benches = BENCH_ORDER.filter((k) => bench[k]);

  return (
    <div>
      <SubHeading>Monthly returns</SubHeading>
      <div className="relative overflow-x-auto pin-first">
        <table className="w-full border-separate border-spacing-x-px border-spacing-y-0">
          <thead>
            <tr className="text-fg-3">
              <th className="text-left font-normal pr-2 py-2 border-b border-rule-2" />
              {MONTHS.map((m) => <th key={m} className="font-normal px-1 py-2 text-center border-b border-rule-2">{m}</th>)}
              <th className="font-normal pl-3 py-2 text-right border-b border-rule-2">Year</th>
              {benches.map((k) => <th key={k} className="font-normal pl-3 py-2 text-right border-b border-rule-2">{BENCHMARK_LABELS[k]}</th>)}
            </tr>
          </thead>
          <tbody>
            {years.map((y) => {
              const yr = yearly.get(y) ?? 0;
              return (
                <tr key={y}>
                  <td className="text-fg-2 pr-2 py-2 whitespace-nowrap border-b border-rule">{y === currentYear ? `${y} YTD` : y}</td>
                  {MONTHS.map((_, i) => {
                    const key = `${y}-${String(i + 1).padStart(2, '0')}`;
                    const r = monthly.get(key);
                    if (r == null) return <td key={key} className="border-b border-rule" />;
                    return (
                      <td
                        key={key}
                        title={`${monthLabel(key)}: ${fmtPct(r, { signed: true })}`}
                        className={`text-center px-1 py-2 min-w-[44px] border-b border-rule ${pnlColor(r)}`}
                        style={{ background: cellBg(r) }}
                      >
                        {(r * 100 > 0 ? '+' : '') + (r * 100).toFixed(1)}
                      </td>
                    );
                  })}
                  <td className={`text-right pl-3 py-2 font-bold border-b border-rule ${pnlColor(yr)}`}>{fmtPct(yr, { signed: true, decimals: 1 })}</td>
                  {benches.map((k) => {
                    const b = bench[k]!.yearly.get(y);
                    return (
                      <td key={k} className={`text-right pl-3 py-2 border-b border-rule ${b != null ? pnlColor(b) : 'text-fg-3'}`}>
                        {b != null ? fmtPct(b, { signed: true, decimals: 1 }) : '—'}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {best && worst && (
        <p className="text-[12px] text-fg-3 mt-3">
          Best month {fmtPct(best.ret, { signed: true, decimals: 1 })} ({monthLabel(best.key)}),
          worst {fmtPct(worst.ret, { signed: true, decimals: 1 })} ({monthLabel(worst.key)}).
          {benches.length > 0 && ' Benchmarks measured over the same days.'}
        </p>
      )}
    </div>
  );
}
