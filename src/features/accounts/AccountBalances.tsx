import type { ReactNode } from 'react';
import type { JournalConfig, AccountType } from '@/types/journal';
import type { AccountStats, JournalStats } from '@/features/journal/useTradeJournal';
import type { FxResult } from '@/features/accounts/useFxRate';
import { useShareMode } from '@/features/share-mode/context';
import { fmtPct, pnlColor } from '@/lib/format';
import { accountDef, accountName, groupByType } from '@/features/accounts/accounts';
import { Money } from '@/ui/Money';
import { Section, TextButton } from '@/ui/primitives';
import { cx } from '@/ui/classes';

interface Props {
  stats: JournalStats;
  config: JournalConfig;
  fx: FxResult;
  onManageCashFlow: () => void;
  onOpenSettings: () => void;
}

interface Line {
  id: string;
  name: string;
  type: AccountType;
  archived: boolean;
  unknown: boolean;
  s: AccountStats;
}

// Rows come straight from Setup > Accounts: grouped by type (groups in the
// order their first account appears), accounts in settings order, archived
// accounts dimmed but still counted. Return % is simple (P&L / starting
// balance) per account; the time-weighted return in Performance compounds and
// adjusts for cash flow, so the two can differ.
export function AccountBalances({ stats, config, fx, onManageCashFlow, onOpenSettings }: Props) {
  const { shareMode } = useShareMode();

  const lines: Line[] = Object.entries(stats.byAccount).map(([id, s]) => {
    const def = accountDef(config, id);
    return { id, name: accountName(config, id), type: def?.type ?? 'other', archived: def?.archived ?? false, unknown: !def, s };
  });
  // Settings order first, then any unknown ids.
  lines.sort((a, b) => {
    const ia = config.accounts.findIndex((x) => x.id === a.id);
    const ib = config.accounts.findIndex((x) => x.id === b.id);
    return (ia < 0 ? 1e9 : ia) - (ib < 0 ? 1e9 : ib);
  });
  const groups = groupByType(lines);

  const tradePnL = stats.totalRealizedPnL;
  const tradeReturnPct = stats.totalStartingBalance > 0 ? tradePnL / stats.totalStartingBalance : 0;

  const totalUsd = stats.totalCurrentBalance;
  const totalOther = fx.rate ? totalUsd * fx.rate : null;

  // In share mode, Current shows each line's share of the USD total.
  const share = (usd: number) => (totalUsd > 0 ? usd / totalUsd : null);

  const actions = (
    <>
      <TextButton onClick={onManageCashFlow}>Deposits &amp; withdrawals</TextButton>
      <TextButton onClick={onOpenSettings}>Edit accounts</TextButton>
    </>
  );

  return (
    <Section title="Account balances" actions={actions} hideActionsInExport>
      <div className="relative overflow-x-auto pin-first">
        <table className="w-full min-w-[560px]">
          <thead>
            <tr>
              <Th className="text-left">Account</Th>
              <Th>Starting</Th>
              <Th>P&amp;L</Th>
              <Th>{shareMode ? 'Share of total' : 'Current'}</Th>
              <Th>Return</Th>
            </tr>
          </thead>
          <tbody>
            {lines.length === 0 && (
              <tr>
                <td colSpan={5} className="py-3 border-b border-rule">
                  <span className="text-fg-3">No accounts yet. </span>
                  <button type="button" onClick={onOpenSettings} className="text-accent hover:text-accent-hover underline underline-offset-4" data-capture-hide>Add the exchange you trade on</button>
                </td>
              </tr>
            )}
            {groups.map((g) => {
              const sum = g.rows.reduce((acc, l) => ({
                start: acc.start + l.s.startingBalance,
                pnl: acc.pnl + l.s.realizedPnL,
                current: acc.current + l.s.currentBalance,
                cash: acc.cash + l.s.cashFlow,
              }), { start: 0, pnl: 0, current: 0, cash: 0 });
              const ret = sum.start > 0 ? sum.pnl / sum.start : 0;
              return (
                <GroupRows key={g.type} label={g.label}>
                  {g.rows.map((l) => (
                    <tr key={l.id} className={cx(l.archived && 'text-fg-3')}>
                      <Td className="text-left">
                        <span className={cx(l.unknown && 'text-warn')}>{l.name}</span>
                        {l.archived && <span className="text-fg-3"> archived</span>}
                      </Td>
                      <Td className="text-fg-2"><Money usd={l.s.startingBalance} /></Td>
                      <Td className={pnlColor(l.s.realizedPnL)}><Money usd={l.s.realizedPnL} signed pct={l.s.returnPct} /></Td>
                      <Td><Current usd={l.s.currentBalance} share={share(l.s.currentBalance)} cashFlow={l.s.cashFlow} /></Td>
                      <Td className={pnlColor(l.s.returnPct)}>{fmtPct(l.s.returnPct, { signed: true })}</Td>
                    </tr>
                  ))}
                  {g.rows.length > 1 && (
                    <tr>
                      <Td className="text-left text-fg-2">{g.label} total</Td>
                      <Td className="text-fg-2"><Money usd={sum.start} /></Td>
                      <Td className={pnlColor(sum.pnl)}><Money usd={sum.pnl} signed pct={ret} /></Td>
                      <Td><Current usd={sum.current} share={share(sum.current)} cashFlow={sum.cash} /></Td>
                      <Td className={pnlColor(ret)}>{fmtPct(ret, { signed: true })}</Td>
                    </tr>
                  )}
                </GroupRows>
              );
            })}


            <tr className="font-bold">
              <Td total className="text-left">Total USD</Td>
              <Td total className="text-fg-2 font-normal"><Money usd={stats.totalStartingBalance} /></Td>
              <Td total className={pnlColor(tradePnL)}><Money usd={tradePnL} signed pct={tradeReturnPct} /></Td>
              <Td total><Money usd={totalUsd} pct={shareMode ? 1 : null} /></Td>
              <Td total className={pnlColor(tradeReturnPct)}>{fmtPct(tradeReturnPct, { signed: true })}</Td>
            </tr>
            {fx.currency && !shareMode && (
              <tr className="font-bold">
                <Td className="text-left">Total {fx.currency}</Td>
                <Td className="text-fg-3 font-normal">—</Td>
                <Td className="text-fg-3 font-normal">—</Td>
                <Td>{totalOther != null ? <Money other={{ amount: totalOther, currency: fx.currency }} /> : <span className="text-fg-3">—</span>}</Td>
                <Td className="text-fg-3 font-normal">—</Td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {fx.currency && (
        <p className="mt-3 text-[12px] text-fg-3">
          {fx.rate
            ? `USD/${fx.currency} ${fx.rate.toFixed(4)} as of ${fx.date ?? '—'}`
            : fx.loading ? 'Fetching exchange rate...'
              : `${fx.currency} rate unavailable right now`}
        </p>
      )}
    </Section>
  );
}

function GroupRows({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <tr><td colSpan={5} className="pt-5 pb-1.5 text-fg-3 border-b border-rule">{label}</td></tr>
      {children}
    </>
  );
}

function Th({ children, className = 'text-right' }: { children: ReactNode; className?: string }) {
  return <th className={cx('py-2 pr-3 last:pr-0 font-normal text-fg-3 border-b border-rule-2 whitespace-nowrap', className)}>{children}</th>;
}

function Td({ children, className = '', total = false }: { children: ReactNode; className?: string; total?: boolean }) {
  return (
    <td className={cx(
      'py-2 pr-3 last:pr-0 whitespace-nowrap align-top',
      total ? 'border-t border-fg-3 border-b border-rule' : 'border-b border-rule',
      className.includes('text-left') ? '' : 'text-right',
      className,
    )}>{children}</td>
  );
}

/** Current balance; in share mode, its share of the total. Cash flow stays neutral grey. */
function Current({ usd, share, cashFlow }: { usd: number; share: number | null; cashFlow: number }) {
  const { shareMode } = useShareMode();
  return (
    <>
      <Money usd={usd} pct={share} />
      {!shareMode && cashFlow !== 0 && (
        <span className="block text-[12px] text-fg-3">incl. <Money usd={cashFlow} signed /> cash</span>
      )}
    </>
  );
}
