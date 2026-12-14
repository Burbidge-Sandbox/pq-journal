import { useMemo } from 'react';
import type { Account, JournalConfig, Trade } from '@/types/journal';
import { accountDef, accountName, allAccountIds } from '@/features/accounts/accounts';
import { fileSlug } from '@/features/settings/journalName';
import { InlineSelect, SubHeading, TextButton } from '@/ui/primitives';
import { cx } from '@/ui/classes';
import { rMultiple } from '@/features/performance/metrics';
import { activeFilterCount, applyFilter, NONE, setFilterKey, WEEKDAY_LABELS, type FilterKey, type TradeFilter } from '@/features/trades/filters';
import { downloadCsv, tradesCsv } from '@/features/trades/csv';
import { Money } from '@/ui/Money';
import { DEMONS, EMOTIONS, EMOTION_LABELS } from '@/types/journal';

const DEMON_LABEL = Object.fromEntries(DEMONS.map((d) => [d.key, d.label])) as Record<string, string>;

interface Props {
  trades: readonly Trade[];
  config: JournalConfig;
  /** Account capital at the start of a date, for share-mode % of account. */
  capitalAt: (account: Account, date: string) => number | null;
  filter: TradeFilter;
  onFilterChange: (next: TradeFilter) => void;
  onEdit: (trade: Trade) => void;
  onDelete: (trade: Trade) => void;
}

const ANY = '';

export function TradeLog({ trades, config, capitalAt, filter, onFilterChange, onEdit, onDelete }: Props) {
  const filtered = useMemo(() => applyFilter(trades, filter), [trades, filter]);
  const assets = useMemo(() => [...new Set(trades.map((t) => t.asset))].sort(), [trades]);
  const setups = useMemo(() => [...new Set(trades.map((t) => t.setup?.trim()).filter((s): s is string => !!s))].sort(), [trades]);
  // Detail filters only appear once some trade has that detail (or the filter is set from a breakdown row).
  const showEmotion = filter.emotion !== undefined || trades.some((t) => t.emotion);
  const showDemon = filter.demon !== undefined || trades.some((t) => t.demons?.length);
  const nActive = activeFilterCount(filter);

  function set<K extends FilterKey>(key: K, raw: string, parse: (v: string) => TradeFilter[K] = (v) => v as TradeFilter[K]) {
    onFilterChange(setFilterKey(filter, key, raw === ANY ? undefined : parse(raw)));
  }

  function exportCsv() {
    const today = new Date().toISOString().slice(0, 10);
    downloadCsv(`${fileSlug(config.name)}-trades-${today}${nActive ? '-filtered' : ''}.csv`, tradesCsv(filtered, (id) => accountName(config, id)));
  }

  const accountOptions = allAccountIds(config, trades).map((id): [string, string] => [
    id, `${accountName(config, id)}${accountDef(config, id)?.archived ? ' (archived)' : ''}`,
  ]);
  const th = 'py-2 pr-3 last:pr-0 font-normal text-fg-3 border-b border-rule-2 whitespace-nowrap';
  const td = 'py-2 pr-3 last:pr-0 border-b border-rule whitespace-nowrap align-top';

  return (
    <div className="min-w-0">
      <SubHeading
        aside={
          <span className="flex items-center gap-5">
            <span>{nActive ? `${filtered.length} of ${trades.length}` : `${trades.length}`} trades</span>
            <TextButton
              onClick={exportCsv}
              disabled={filtered.length === 0}
              title="Download the trades shown as CSV (full values, for your records)"
            >Export CSV</TextButton>
          </span>
        }
      >Trade log</SubHeading>

      {/* Filter bar: every control shows its options (recognition over recall). */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 mb-3">
        <FilterSelect label="Account" value={filter.account ?? ANY} onChange={(v) => set('account', v)} options={accountOptions} />
        <FilterSelect label="Asset" value={filter.asset ?? ANY} onChange={(v) => set('asset', v)}
          options={assets.map((a) => [a, a])} />
        {(setups.length > 0 || filter.setup !== undefined) && (
          <FilterSelect label="Setup" value={filter.setup ?? ANY} onChange={(v) => set('setup', v)}
            options={[...setups.map((s): [string, string] => [s, s]), [NONE, 'none tagged']]} />
        )}
        <FilterSelect label="Type" value={filter.type ?? ANY} onChange={(v) => set('type', v)}
          options={[['scalp', 'Scalp'], ['swing', 'Swing']]} />
        <FilterSelect label="Side" value={filter.direction ?? ANY} onChange={(v) => set('direction', v)}
          options={[['long', 'Long'], ['short', 'Short']]} />
        <FilterSelect label="Result" value={filter.result ?? ANY} onChange={(v) => set('result', v)}
          options={[['win', 'Win'], ['loss', 'Loss'], ['be', 'Breakeven']]} />
        <FilterSelect label="Rules" value={filter.rules ?? ANY} onChange={(v) => set('rules', v)}
          options={[['followed', 'Followed'], ['broken', 'Broken']]} />
        <FilterSelect label="Weekday" value={filter.weekday == null ? ANY : String(filter.weekday)} onChange={(v) => set('weekday', v, Number)}
          options={WEEKDAY_LABELS.map((d, i) => [String(i), d])} />
        {showEmotion && (
          <FilterSelect label="Emotion" value={filter.emotion ?? ANY} onChange={(v) => set('emotion', v as TradeFilter['emotion'] & string)}
            options={[...EMOTIONS.map((e): [string, string] => [e.key, e.label]), [NONE, 'not recorded']]} />
        )}
        {showDemon && (
          <FilterSelect label="Demon" value={filter.demon ?? ANY} onChange={(v) => set('demon', v as TradeFilter['demon'] & string)}
            options={[...DEMONS.map((d): [string, string] => [d.key, d.label]), [NONE, 'none']]} />
        )}
        {filter.day && (
          <TextButton
            onClick={() => onFilterChange(setFilterKey(filter, 'day', undefined))}
            aria-label={`Clear filter for ${filter.day}`}
            className="text-fg border-b border-accent py-1"
          >Day: {filter.day} ×</TextButton>
        )}
        {nActive > 0 && <TextButton onClick={() => onFilterChange({})} className="text-accent hover:text-accent-hover">Clear all</TextButton>}
      </div>

      <div className="relative overflow-x-auto pin-first">
        <table className="w-full">
          <thead>
            <tr>
              <th className={cx(th, 'text-left')}>Date</th>
              <th className={cx(th, 'text-left')}>Account</th>
              <th className={cx(th, 'text-left')}>Asset</th>
              <th className={cx(th, 'text-left')}>Type</th>
              <th className={cx(th, 'text-left')}>Side</th>
              <th className={cx(th, 'text-left')}>Result</th>
              <th className={cx(th, 'text-right')}>Risk</th>
              <th className={cx(th, 'text-right')}>P&amp;L</th>
              <th className={cx(th, 'text-left')}>Rules</th>
              <th className={th}><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 && (
              <tr>
                <td colSpan={10} className={cx(td, 'py-3 text-fg-3')}>
                  {trades.length === 0 ? 'No trades yet. Add one to get started.' : 'No trades match these filters.'}
                </td>
              </tr>
            )}
            {filtered.map((t) => (
              <tr key={t.id} className="hover:bg-raise">
                <td className={cx(td, 'text-fg-2')}>{t.trade_date}</td>
                <td className={cx(td, 'text-fg-2', !accountDef(config, t.account) && 'text-warn')}>{accountName(config, t.account)}</td>
                <td className={td}>
                  <span className="font-bold">{t.asset}</span>
                  {(t.setup || t.emotion) && (
                    <span className="block text-[12px] text-fg-3 truncate max-w-[160px]">
                      {[t.setup, t.emotion ? EMOTION_LABELS[t.emotion] : null].filter(Boolean).join(', ')}
                    </span>
                  )}
                </td>
                <td className={cx(td, 'text-fg-2')}>{t.trade_type === 'scalp' ? 'Scalp' : 'Swing'}</td>
                <td className={cx(td, 'text-fg-2')}>{t.direction === 'long' ? 'Long' : 'Short'}</td>
                <td className={cx(td, 'text-fg-2')}>
                  {t.result === 'win' ? 'Win' : t.result === 'loss' ? 'Loss' : 'BE'}
                  {t.position_open && (
                    <span className="block text-[12px] text-fg-3" title="Position still open">
                      Open{t.close_pct != null ? `, ${t.close_pct}% closed` : ''}
                    </span>
                  )}
                </td>
                <td className={cx(td, 'text-right')}>
                  <Money usd={t.risk_usd} pct={pctOf(t.risk_usd, capitalAt(t.account, t.trade_date))} />
                </td>
                <td className={cx(td, 'text-right', t.pnl_usd > 0 ? 'text-up' : t.pnl_usd < 0 ? 'text-down' : 'text-fg-3')}>
                  <Money usd={t.pnl_usd} signed r={rMultiple(t)} pct={pctOf(t.pnl_usd, capitalAt(t.account, t.trade_date))} />
                </td>
                <td className={td}>
                  {t.followed_rules ? <span className="text-fg-2">Yes</span> : <span className="text-warn">No</span>}
                  {!!t.demons?.length && (
                    <span className="block text-[12px] text-warn" title={t.demons.map((d) => DEMON_LABEL[d] ?? d).join(', ')}>
                      {t.demons.length} demon{t.demons.length > 1 ? 's' : ''}
                    </span>
                  )}
                </td>
                <td className={cx(td, 'text-right')}>
                  <span className="inline-flex gap-4">
                    {t.chart_url && /^https?:\/\//i.test(t.chart_url) && (
                      <a href={t.chart_url} target="_blank" rel="noopener noreferrer" title="Open chart" className="text-fg-2 hover:text-fg underline decoration-rule-2 underline-offset-2">Chart</a>
                    )}
                    <TextButton onClick={() => onEdit(t)}>Edit</TextButton>
                    <TextButton danger onClick={() => onDelete(t)}>Delete</TextButton>
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function FilterSelect({ label, value, onChange, options }: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: Array<[string, string]>;
}) {
  return (
    <InlineSelect label={label} value={value} active={value !== ANY} onChange={(e) => onChange(e.target.value)}>
      <option value={ANY}>{label}: all</option>
      {options.map(([v, l]) => <option key={v} value={v}>{label}: {l}</option>)}
    </InlineSelect>
  );
}

function pctOf(usd: number, capital: number | null): number | null {
  return capital ? usd / capital : null;
}
