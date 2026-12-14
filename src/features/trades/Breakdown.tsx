import { useMemo, useState } from 'react';
import type { JournalConfig, Trade } from '@/types/journal';
import { accountName } from '@/features/accounts/accounts';
import { breakdown, DIMENSION_FILTER, DIMENSIONS, type Dimension } from '@/features/trades/breakdowns';
import { applyFilter, setFilterKey, type TradeFilter } from '@/features/trades/filters';
import { fmtPct, fmtR, fmtRatio } from '@/lib/format';
import { useShareMode } from '@/features/share-mode/context';
import { Money } from '@/ui/Money';
import { Section, Segmented } from '@/ui/primitives';
import { cx } from '@/ui/classes';

interface Props {
  trades: readonly Trade[];
  config: JournalConfig;
  filter: TradeFilter;
  onFilterChange: (next: TradeFilter) => void;
}

/**
 * Where the edge comes from. Each row is a group of trades scored in R, so the
 * view is shareable as is. Rows respect every trade-log filter except their
 * own dimension (cross-filtering), and clicking a row filters the log to it.
 */
export function Breakdown({ trades, config, filter, onFilterChange }: Props) {
  const [dim, setDim] = useState<Dimension>('asset');
  const { shareMode } = useShareMode();
  const key = DIMENSION_FILTER[dim];

  const rows = useMemo(
    () => breakdown(applyFilter(trades, filter, key), dim, (id) => accountName(config, id)),
    [trades, filter, key, dim, config],
  );
  const maxAbsR = Math.max(0.0001, ...rows.map((r) => Math.abs(r.totalR)));

  const th = 'py-2 pr-3 last:pr-0 font-normal text-fg-3 border-b border-rule-2 whitespace-nowrap';
  const td = 'py-2 pr-3 last:pr-0 border-b border-rule whitespace-nowrap';

  return (
    <Section
      title="Breakdown"
      description={<>Click a row to filter the trade log.{dim === 'demon' && ' A trade with several demons counts in each row.'}</>}
      actions={<Segmented label="Group by" options={DIMENSIONS} value={dim} onChange={setDim} />}
    >
      <div className="relative overflow-x-auto pin-first">
        <table className="w-full min-w-[640px]">
          <thead>
            <tr>
              <th className={cx(th, 'text-left')}>Group</th>
              <th className={cx(th, 'text-right')}>Trades</th>
              <th className={cx(th, 'text-right')}>Win rate</th>
              <th className={cx(th, 'text-right')}>Avg R</th>
              <th className={cx(th, 'text-left w-[30%] pl-4')}>Total R</th>
              <th className={cx(th, 'text-right')}>PF</th>
              {!shareMode && <th className={cx(th, 'text-right')}>P&amp;L</th>}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={shareMode ? 6 : 7} className={cx(td, 'py-3 text-fg-3')}>
                  {trades.length === 0 ? 'No trades yet. Rows appear here as you log trades.' : 'No trades match these filters.'}
                </td>
              </tr>
            )}
            {rows.map((r) => {
              const active = filter[key] === r.filterValue;
              const width = `${(Math.abs(r.totalR) / maxAbsR) * 50}%`;
              const toggle = () => onFilterChange(setFilterKey(filter, key, active ? undefined : r.filterValue));
              return (
                <tr key={r.key} onClick={toggle} className={cx('cursor-pointer', active ? 'bg-raise' : 'hover:bg-raise')}>
                  <td className={cx(td, 'relative')}>
                    {active && <span aria-hidden className="absolute -left-3 top-2 bottom-2 w-0.5 bg-accent" />}
                    <button
                      type="button"
                      aria-pressed={active}
                      className={cx('text-left', active ? 'text-fg font-bold' : 'text-fg')}
                      onClick={(e) => { e.stopPropagation(); toggle(); }}
                    >{r.label}</button>
                  </td>
                  <td className={cx(td, 'text-right')}>
                    {r.trades}
                    <span className="text-fg-3"> {r.wins}W {r.losses}L{r.be ? ` ${r.be}BE` : ''}</span>
                  </td>
                  <td className={cx(td, 'text-right')}>{r.winRate == null ? '—' : fmtPct(r.winRate, { decimals: 0 })}</td>
                  <td className={cx(td, 'text-right', rColor(r.avgR))}>{r.avgR == null ? '—' : fmtR(r.avgR)}</td>
                  <td className={cx(td, 'pl-4')}>
                    {/* Diverging bar around a centre zero line: length = |total R| */}
                    <div className="flex items-center gap-3">
                      <div className="relative h-1.5 flex-1 min-w-[80px]">
                        <div className="absolute -inset-y-1 left-1/2 w-px bg-rule-2" />
                        {r.rTrades > 0 && (
                          <div className={cx('absolute inset-y-0', r.totalR >= 0 ? 'left-1/2 bg-up' : 'right-1/2 bg-down')} style={{ width }} />
                        )}
                      </div>
                      <span className={cx('w-16 text-right', rColor(r.rTrades ? r.totalR : null))}>
                        {r.rTrades ? fmtR(r.totalR) : '—'}
                      </span>
                    </div>
                  </td>
                  <td className={cx(td, 'text-right')}>{fmtRatio(r.profitFactor)}</td>
                  {!shareMode && (
                    <td className={cx(td, 'text-right', rColor(r.pnl))}><Money usd={r.pnl} signed /></td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Section>
  );
}

function rColor(v: number | null): string {
  if (v == null || v === 0) return 'text-fg-3';
  return v > 0 ? 'text-up' : 'text-down';
}
