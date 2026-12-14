import { useMemo, useState, type ReactNode } from 'react';
import { useUndoToast } from '@/ui/useUndoToast';
import { UndoToast } from '@/ui/UndoToast';
import type { UsePropFirmsResult } from '@/features/prop/usePropFirms';
import { PROP_FIRMS, PROP_TXN_LABELS, type PropAccount, type PropState, type PropTxnType } from '@/features/prop/types';
import { accountTotals, daysBetween, fmtSize, propTotals, totalsByFirm, txnSign } from '@/features/prop/propStats';
import { fmtPct, pnlColor } from '@/lib/format';
import { useShareMode } from '@/features/share-mode/context';
import { Money } from '@/ui/Money';
import { Button, Section, Stat, StatRow, SubHeading, TextButton } from '@/ui/primitives';
import { cx, toneOf } from '@/ui/classes';
import { PropEntryDialog, type PropEntryMode } from '@/features/prop/PropEntryDialog';

interface Props {
  prop: UsePropFirmsResult;
}

function todayLocal(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function accountName(a: PropAccount): string {
  return `${a.firm} ${fmtSize(a.size)}${a.label ? ` · ${a.label}` : ''}`;
}

export function PropFirms({ prop }: Props) {
  const { state } = prop;
  const [entry, setEntry] = useState<PropEntryMode | null>(null);
  const [showArchive, setShowArchive] = useState(false);
  const [showLedger, setShowLedger] = useState(false);
  const undo = useUndoToast();
  const { shareMode } = useShareMode();

  const totals = useMemo(() => propTotals(state.accounts, state.txns), [state]);
  const byFirm = useMemo(() => totalsByFirm(state), [state]);
  const today = todayLocal();

  const evals = state.accounts.filter((a) => a.status === 'evaluation');
  const funded = state.accounts.filter((a) => a.status === 'funded');
  const archive = state.accounts.filter((a) => a.status === 'failed' || a.status === 'closed');
  const byId = useMemo(() => new Map(state.accounts.map((a) => [a.id, a])), [state.accounts]);

  /** Run a change and offer Undo for a few seconds (instead of confirm dialogs). */
  function withUndo(message: string, action: () => void) {
    const prev = state;
    action();
    undo.offer(message, () => prop.restore(prev));
  }

  return (
    <Section
      title="Prop firms"
      hideActionsInExport
      description="Evaluation spend versus payouts. Kept separate: not part of your trading account totals or returns."
      actions={
        <>
          <Button
            onClick={() => setEntry({ kind: 'payout' })}
            disabled={funded.length === 0}
            title={funded.length === 0 ? 'Mark an evaluation as passed first' : undefined}
          >Log payout</Button>
          <Button onClick={() => setEntry({ kind: 'buy' })}>Buy evaluation</Button>
        </>
      }
    >
      {prop.syncError && <p className="-mt-2 mb-3 text-warn">{prop.syncError}</p>}

      <StatRow cols={6}>
        <Stat
          label="Net"
          value={<Money usd={totals.net} signed pct={null} />}
          tone={shareMode ? undefined : toneOf(totals.net)}
          dim={shareMode}
          sub="Paid out minus spent"
        />
        <Stat label="Spent" value={<Money usd={totals.spent} />} dim={shareMode} sub={`${totals.evaluations} evaluation${totals.evaluations === 1 ? '' : 's'}`} />
        <Stat label="Paid out" value={<Money usd={totals.paidOut} />} dim={shareMode} sub={`${state.txns.filter((t) => t.type === 'payout').length} payouts`} />
        <Stat
          label="ROI"
          value={totals.roi != null ? fmtPct(totals.roi, { signed: true, decimals: 1 }) : '—'}
          tone={totals.roi != null ? toneOf(totals.roi) : undefined}
          dim={totals.roi == null}
          sub={totals.roi != null ? `${(1 + totals.roi).toFixed(2)}× money back` : 'Nothing spent yet'}
        />
        <Stat
          label="Pass rate"
          value={totals.passRate != null ? fmtPct(totals.passRate, { decimals: 0 }) : '—'}
          dim={totals.passRate == null}
          sub={`${totals.passed} passed, ${totals.failed} failed, ${totals.inEvaluation} live`}
        />
        <Stat
          label="Cost per funded"
          value={totals.costPerFunded != null ? <Money usd={totals.costPerFunded} /> : '—'}
          dim={totals.costPerFunded == null || shareMode}
          sub="Total spent ÷ passed"
        />
      </StatRow>

      {byFirm.length > 0 && (
        <div className="mt-6 relative overflow-x-auto pin-first">
          <table className="w-full min-w-[640px]">
            <thead>
              <tr>
                <Th>Firm</Th><Th right>Evals</Th><Th right>Passed</Th><Th right>Failed</Th><Th right>Pass rate</Th>
                <Th right>Spent</Th><Th right>Paid out</Th><Th right>Net</Th><Th right>ROI</Th>
              </tr>
            </thead>
            <tbody>
              {byFirm.map(({ firm, totals: f }) => (
                <tr key={firm}>
                  <Td className="text-fg font-bold">{firm}</Td>
                  <Td right>{f.evaluations}</Td>
                  <Td right>{f.passed}</Td>
                  <Td right>{f.failed}</Td>
                  <Td right>{f.passRate != null ? fmtPct(f.passRate, { decimals: 0 }) : '—'}</Td>
                  <Td right><Money usd={f.spent} /></Td>
                  <Td right><Money usd={f.paidOut} /></Td>
                  <Td right className={shareMode ? 'text-fg-3' : pnlColor(f.net)}><Money usd={f.net} signed pct={null} /></Td>
                  <Td right className={f.roi != null ? pnlColor(f.roi) : 'text-fg-3'}>{f.roi != null ? fmtPct(f.roi, { signed: true, decimals: 1 }) : '—'}</Td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="mt-8 grid grid-cols-1 md:grid-cols-2 gap-10">
        <Column title="Funded" count={funded.length} empty="No funded accounts yet.">
          {funded.map((a) => (
            <AccountCard key={a.id} account={a} txns={state.txns} today={today}>
              <CardAction primary onClick={() => setEntry({ kind: 'payout', accountId: a.id })}>Log payout</CardAction>
              <CardAction onClick={() => setEntry({ kind: 'cost', accountId: a.id })}>Add cost</CardAction>
              <CardAction onClick={() => withUndo(`${accountName(a)} closed`, () => prop.closeFunded(a.id, today))}>Close</CardAction>
            </AccountCard>
          ))}
        </Column>
        <Column title="In evaluation" count={evals.length} empty="Log each evaluation you buy, then mark it passed or failed.">
          {evals.map((a) => (
            <AccountCard key={a.id} account={a} txns={state.txns} today={today}>
              <CardAction primary onClick={() => withUndo(`${accountName(a)} marked passed`, () => prop.markPassed(a.id, today))}>Passed</CardAction>
              <CardAction onClick={() => withUndo(`${accountName(a)} marked failed`, () => prop.markFailed(a.id, today))}>Failed</CardAction>
              <CardAction onClick={() => setEntry({ kind: 'cost', accountId: a.id })}>Add cost</CardAction>
              <CardAction danger onClick={() => withUndo(`${accountName(a)} deleted`, () => prop.removeAccount(a.id))}>Delete</CardAction>
            </AccountCard>
          ))}
        </Column>
      </div>

      {archive.length > 0 && (
        <div className="mt-6" data-capture-hide>
          <Disclosure open={showArchive} onToggle={() => setShowArchive((v) => !v)}>Failed &amp; closed ({archive.length})</Disclosure>
          {showArchive && (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-x-10 mt-2">
              {archive.map((a) => (
                <AccountCard key={a.id} account={a} txns={state.txns} today={today} muted>
                  <CardAction onClick={() => withUndo(`${accountName(a)} reopened`, () => prop.reopen(a.id))}>Reopen</CardAction>
                  <CardAction danger onClick={() => withUndo(`${accountName(a)} deleted`, () => prop.removeAccount(a.id))}>Delete</CardAction>
                </AccountCard>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="mt-6" data-capture-hide={showLedger ? undefined : ''}>
        <Disclosure open={showLedger} onToggle={() => setShowLedger((v) => !v)}>Ledger ({state.txns.length})</Disclosure>
        {showLedger && (
          <div className="mt-2 max-h-[360px] overflow-y-auto">
            <table className="w-full">
              <thead className="sticky top-0 bg-bg">
                <tr>
                  <Th>Date</Th><Th>Account</Th><Th>Type</Th><Th>Note</Th><Th right>Amount</Th><Th />
                </tr>
              </thead>
              <tbody>
                {[...state.txns].sort((x, y) => y.date.localeCompare(x.date)).map((t) => {
                  const a = byId.get(t.accountId);
                  const kind = txnSign(t.type);
                  return (
                    <tr key={t.id}>
                      <Td className="text-fg-2">{t.date}</Td>
                      <Td>{a ? accountName(a) : <span className="text-fg-3">Deleted account</span>}</Td>
                      <Td className="text-fg-2">{PROP_TXN_LABELS[t.type]}</Td>
                      <Td className="text-fg-3 truncate max-w-[200px]">{t.note ?? ''}</Td>
                      <Td right><Money usd={kind === 'cost' ? -t.amount : t.amount} signed /></Td>
                      <Td right>
                        <TextButton danger onClick={() => withUndo(`${PROP_TXN_LABELS[t.type]} deleted`, () => prop.removeTxn(t.id))}>Delete</TextButton>
                      </Td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <UndoToast toast={undo.toast} onUndo={undo.runUndo} />

      {entry && (
        <PropEntryDialog
          mode={entry}
          state={state}
          firms={[...new Set([...PROP_FIRMS, ...state.accounts.map((a) => a.firm)])]}
          today={today}
          onBuy={(input) => { prop.buyEval(input); setEntry(null); }}
          onTxn={(accountId, type: PropTxnType, amount, date, note) => { prop.addTxn(accountId, type, amount, date, note); setEntry(null); }}
          onClose={() => setEntry(null)}
        />
      )}
    </Section>
  );
}

function Disclosure({ open, onToggle, children }: { open: boolean; onToggle: () => void; children: ReactNode }) {
  return (
    <TextButton onClick={onToggle} aria-expanded={open}>
      <span aria-hidden className="inline-block w-3">{open ? '−' : '+'}</span>{children}
    </TextButton>
  );
}

function Column({ title, count, empty, children }: { title: string; count: number; empty: string; children: ReactNode }) {
  return (
    <div>
      <SubHeading aside={String(count)}>{title}</SubHeading>
      {count === 0
        ? <p className="py-3 border-t border-rule text-fg-3">{empty}</p>
        : <div className="border-t border-rule">{children}</div>}
    </div>
  );
}

function AccountCard({ account: a, txns, today, muted = false, children }: {
  account: PropAccount; txns: PropState['txns']; today: string; muted?: boolean; children: ReactNode;
}) {
  const t = accountTotals(a.id, txns);
  const end = a.endedOn ?? today;
  const status = a.status === 'evaluation'
    ? `Day ${daysBetween(a.openedOn, end) + 1} of evaluation`
    : a.status === 'funded'
      ? `Funded ${a.passedOn ? `${daysBetween(a.passedOn, today)}d ago` : ''}`
      : a.status === 'failed'
        ? `Failed after ${daysBetween(a.openedOn, end)}d`
        : `Closed ${a.endedOn ?? ''}`;
  return (
    <div className={cx('py-3 border-b border-rule', muted && 'text-fg-3')}>
      <div className="flex items-baseline justify-between gap-3">
        <p className={cx('font-bold truncate', muted ? 'text-fg-2' : 'text-fg')}>
          {a.firm} {fmtSize(a.size)}
          {a.label && <span className="text-fg-2 font-normal">, {a.label}</span>}
        </p>
        <p className="text-fg-3 whitespace-nowrap">{status}</p>
      </div>
      <p className="text-[12px] text-fg-3 mt-0.5">
        Spent <span className="text-fg-2"><Money usd={t.spent} /></span>
        {t.paidOut > 0 && <>, paid out <span className="text-fg-2"><Money usd={t.paidOut} /></span></>}
        , since {a.openedOn}
      </p>
      <div data-capture-hide className="flex flex-wrap items-center gap-x-4 gap-y-1 mt-2">{children}</div>
    </div>
  );
}

function CardAction({ onClick, children, primary = false, danger = false }: {
  onClick: () => void; children: ReactNode; primary?: boolean; danger?: boolean;
}) {
  // Outlined, not orange: the accent is reserved for the page's one primary action.
  if (primary) return <Button onClick={onClick} className="h-[26px] px-2.5">{children}</Button>;
  return <TextButton danger={danger} onClick={onClick}>{children}</TextButton>;
}

function Th({ children, right = false }: { children?: ReactNode; right?: boolean }) {
  return <th className={cx('py-2 pr-3 last:pr-0 font-normal text-fg-3 border-b border-rule-2 whitespace-nowrap', right ? 'text-right' : 'text-left')}>{children}</th>;
}

function Td({ children, right = false, className = '' }: { children?: ReactNode; right?: boolean; className?: string }) {
  return <td className={cx('py-2 pr-3 last:pr-0 border-b border-rule whitespace-nowrap', right ? 'text-right' : 'text-left', className)}>{children}</td>;
}
