import { useMemo, useState, type ReactNode } from 'react';
import { ACCOUNT_TYPES, DEFAULT_JOURNAL_NAME, HOME_CURRENCIES, MAX_JOURNAL_NAME, type AccountDef, type AccountType, type JournalConfig, type Payout, type Trade } from '@/types/journal';
import { useShareMode } from '@/features/share-mode/context';
import { SHARE_BLUR } from '@/lib/format';
import { accountUsage, MAX_ACCOUNT_NAME, newAccountId, validateAccounts } from '@/features/accounts/accounts';
import { Button, Input, PrimaryButton, Section, Select, TextButton } from '@/ui/primitives';
import { cx } from '@/ui/classes';
import { Row } from '@/features/settings/Row';
import { BenchmarkRow } from '@/features/settings/BenchmarkRow';
import { BackupRow } from '@/features/backup/BackupRow';
import { PublicPageRow } from '@/features/settings/PublicPageRow';
import { LOCAL_MODE } from '@/lib/mode';
import { GetStarted } from '@/features/onboarding/GetStarted';

const currencyNames = (() => {
  try { return new Intl.DisplayNames(undefined, { type: 'currency' }); } catch { return null; }
})();

function currencyName(code: string): string {
  return currencyNames?.of(code) ?? code;
}

function jump(id: string) {
  document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

interface Props {
  config: JournalConfig;
  trades: readonly Trade[];
  payouts: readonly Payout[];
  /** Shown at the top, e.g. why the user was sent here. */
  notice?: string | null;
  onSave: (next: JournalConfig) => void;
  /** Deletes the account with all its trades and cash flow. Irreversible. Resolves to trades deleted. */
  onDeleteAccount: (id: string) => Promise<number>;
  onBack: () => void;
  /** Leaves Setup and opens the trade form. */
  onAddTrade: () => void;
}

/** A row being edited. New rows get a real id from their name when saved. */
interface DraftAccount extends Omit<AccountDef, 'startingBalance'> {
  isNew: boolean;
  startingBalance: string;
}

const toDraft = (a: AccountDef): DraftAccount => ({ ...a, isNew: false, startingBalance: String(a.startingBalance) });

export function SettingsPage({ config, trades, payouts, notice, onSave, onDeleteAccount, onBack, onAddTrade }: Props) {
  const { shareMode } = useShareMode();
  const [accounts, setAccounts] = useState<DraftAccount[]>(() => config.accounts.map(toDraft));
  const [maxDailyLoss, setMaxDailyLoss] = useState(config.maxDailyLoss != null ? String(config.maxDailyLoss) : '');
  const [maxScalps, setMaxScalps] = useState(String(config.maxScalpsPerDay));
  const [name, setName] = useState(config.name);
  const [homeCurrency, setHomeCurrency] = useState(config.homeCurrency ?? '');
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [deleting, setDeleting] = useState<string | null>(null);

  const usage = useMemo(() => accountUsage(trades, payouts), [trades, payouts]);
  const unknownIds = useMemo(
    () => [...usage.keys()].filter((id) => !config.accounts.some((a) => a.id === id) && !accounts.some((a) => a.id === id)),
    [usage, config.accounts, accounts],
  );

  const next = useMemo((): { config: JournalConfig; error: string | null } => {
    const taken: string[] = accounts.filter((a) => !a.isNew).map((a) => a.id);
    const list: AccountDef[] = accounts.map((a) => {
      const id = a.isNew ? newAccountId(a.name, taken) : a.id;
      if (a.isNew) taken.push(id);
      const sb = a.startingBalance.trim() === '' ? 0 : Number(a.startingBalance);
      return { id, name: a.name.trim(), type: a.type, startingBalance: sb, archived: a.archived };
    });
    const loss = maxDailyLoss.trim() === '' ? null : Number(maxDailyLoss);
    const scalps = Number(maxScalps);
    const err = validateAccounts(list)
      ?? (loss != null && (!Number.isFinite(loss) || loss <= 0) ? 'Daily max loss must be a positive number, or empty for off.' : null)
      ?? (!Number.isInteger(scalps) || scalps < 0 ? 'Max scalps must be a whole number, 0 or more.' : null);
    return {
      config: {
        ...config,
        name: name.trim() || DEFAULT_JOURNAL_NAME,
        accounts: list,
        maxDailyLoss: loss,
        maxScalpsPerDay: Number.isFinite(scalps) ? scalps : config.maxScalpsPerDay,
        homeCurrency: homeCurrency || null,
      },
      error: err,
    };
  }, [accounts, maxDailyLoss, maxScalps, name, homeCurrency, config]);

  const dirty = JSON.stringify(next.config) !== JSON.stringify(config);
  const balanceChanged = accounts.some((a) => {
    const before = config.accounts.find((x) => x.id === a.id);
    return before && !a.isNew && Number(a.startingBalance) !== before.startingBalance;
  });

  function edit(i: number, patch: Partial<DraftAccount>) {
    setSaved(false);
    setAccounts((cur) => cur.map((a, j) => (j === i ? { ...a, ...patch } : a)));
  }

  function move(i: number, delta: number) {
    setSaved(false);
    setAccounts((cur) => {
      const j = i + delta;
      if (j < 0 || j >= cur.length) return cur;
      const out = [...cur];
      [out[i], out[j]] = [out[j], out[i]];
      return out;
    });
  }

  function addAccount(seed?: Partial<DraftAccount>) {
    setSaved(false);
    setAccounts((cur) => [...cur, {
      id: `new-${Date.now()}`, isNew: true, name: '', type: 'perps', startingBalance: '', archived: false, ...seed,
    }]);
  }

  function save() {
    setError(null);
    if (next.error) { setError(next.error); return; }
    onSave(next.config);
    setAccounts(next.config.accounts.map(toDraft));
    setName(next.config.name);
    setSaved(true);
  }

  function back() {
    if (dirty) { setConfirmLeave(true); return; }
    onBack();
  }

  async function deletePermanently(id: string) {
    setError(null);
    try {
      await onDeleteAccount(id);
      setAccounts((cur) => cur.filter((a) => a.id !== id));
      setDeleting(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Delete failed');
    }
  }

  const th = 'py-2 pr-3 last:pr-0 font-normal text-fg-3 border-b border-rule-2 whitespace-nowrap text-left';
  const td = 'py-2 pr-3 last:pr-0 border-b border-rule align-middle';

  return (
    <Section
      title="Setup"
      description="Saving never changes past trades. Only Delete permanently removes them."
      actions={
        <>
          {saved && !dirty && <span className="text-fg-3">Saved</span>}
          <TextButton onClick={back}>Back to journal</TextButton>
          <PrimaryButton onClick={save} disabled={!dirty}>Save</PrimaryButton>
        </>
      }
    >
      {notice && <p className="mb-6 py-2.5 border-y border-accent text-fg">{notice}</p>}
      {confirmLeave && (
        <div role="alert" className="mb-6 py-2.5 border-y border-warn flex flex-wrap items-center gap-x-5 gap-y-2">
          <span className="text-warn">You have unsaved changes.</span>
          <TextButton onClick={() => { setConfirmLeave(false); onBack(); }}>Discard and go back</TextButton>
          <TextButton onClick={() => setConfirmLeave(false)} className="text-fg">Keep editing</TextButton>
        </div>
      )}
      {error && <p role="alert" className="mb-6 py-2.5 border-y border-down text-down">{error}</p>}

      <GetStarted
        hasAccounts={config.accounts.length > 0}
        hasTrades={trades.length > 0}
        onAddAccount={() => { addAccount(); jump('setup-accounts'); }}
        onAddTrade={onAddTrade}
        onJump={jump}
      />

      <Row title="Name" description="Shown in the top bar, the browser tab and the sign-in screen.">
        <label className="block w-72 max-w-full">
          <span className="sr-only">Journal name</span>
          <Input
            value={name}
            maxLength={MAX_JOURNAL_NAME}
            placeholder={DEFAULT_JOURNAL_NAME}
            onChange={(e) => { setSaved(false); setName(e.target.value); }}
          />
          <span className="block mt-1 text-[12px] text-fg-3">Leave empty to use {DEFAULT_JOURNAL_NAME}.</span>
        </label>
      </Row>

      <Row title="Currency" description="Trades and balances are in USD. Optionally also show your balance total in your own currency.">
        <label className="block w-72 max-w-full">
          <span className="sr-only">Second currency for the balance total</span>
          <Select value={homeCurrency} onChange={(e) => { setSaved(false); setHomeCurrency(e.target.value); }}>
            <option value="">USD only</option>
            {HOME_CURRENCIES.map((c) => <option key={c} value={c}>{c} · {currencyName(c)}</option>)}
          </Select>
          <span className="block mt-1 text-[12px] text-fg-3">Converted at the daily European Central Bank rate. Hidden in share mode.</span>
        </label>
      </Row>

      <Row
        id="setup-accounts"
        title="Accounts"
        description="The exchanges and brokers you trade on, stocks included. They appear in the trade form, filters, breakdown and account balances, in this order."
      >
        <div className={cx('relative overflow-x-auto pin-first', shareMode && SHARE_BLUR)}>
          <table className="w-full min-w-[640px]">
            <thead>
              <tr>
                <th className={th}>Name</th>
                <th className={th}>Type</th>
                <th className={cx(th, 'text-right')}>Starting balance $</th>
                <th className={cx(th, 'text-right')}>Trades</th>
                <th className={th}><span className="sr-only">Order</span></th>
                <th className={th}><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {accounts.length === 0 && (
                <tr><td colSpan={6} className={cx(td, 'py-4 text-fg-3')}>No accounts yet. Add the exchange you trade on.</td></tr>
              )}
              {accounts.map((a, i) => {
                const u = usage.get(a.id) ?? { trades: 0, payouts: 0 };
                const hasHistory = !a.isNew && (u.trades > 0 || u.payouts > 0);
                return (
                  <AccountRow key={a.id}>
                    <tr className={cx(a.archived && 'text-fg-3')}>
                      <td className={td}>
                        <Input
                          aria-label="Account name"
                          value={a.name}
                          maxLength={MAX_ACCOUNT_NAME}
                          placeholder="e.g. Bybit"
                          autoFocus={a.isNew && !a.name}
                          onChange={(e) => edit(i, { name: e.target.value })}
                          className={cx('h-7', a.archived && 'text-fg-3')}
                        />
                      </td>
                      <td className={cx(td, 'w-32')}>
                        <Select aria-label="Account type" value={a.type} onChange={(e) => edit(i, { type: e.target.value as AccountType })} className="h-7">
                          {ACCOUNT_TYPES.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
                        </Select>
                      </td>
                      <td className={cx(td, 'w-36')}>
                        <Input
                          aria-label="Starting balance"
                          type="number"
                          min="0"
                          step="0.01"
                          value={a.startingBalance}
                          placeholder="0.00"
                          onChange={(e) => edit(i, { startingBalance: e.target.value })}
                          className="h-7 text-right"
                        />
                      </td>
                      <td className={cx(td, 'text-right w-20', u.trades ? 'text-fg-2' : 'text-fg-3')}>{a.isNew ? '—' : u.trades}</td>
                      <td className={cx(td, 'w-14 whitespace-nowrap')}>
                        <span className="flex gap-2">
                          <TextButton onClick={() => move(i, -1)} disabled={i === 0} aria-label={`Move ${a.name || 'account'} up`}>↑</TextButton>
                          <TextButton onClick={() => move(i, 1)} disabled={i === accounts.length - 1} aria-label={`Move ${a.name || 'account'} down`}>↓</TextButton>
                        </span>
                      </td>
                      <td className={cx(td, 'text-right whitespace-nowrap')}>
                        <span className="inline-flex gap-4">
                          {hasHistory ? (
                            <>
                              <TextButton onClick={() => edit(i, { archived: !a.archived })}>{a.archived ? 'Restore' : 'Archive'}</TextButton>
                              {a.archived && (
                                <TextButton danger onClick={() => setDeleting(deleting === a.id ? null : a.id)} aria-expanded={deleting === a.id}>Delete permanently</TextButton>
                              )}
                            </>
                          ) : (
                            <TextButton danger onClick={() => { setSaved(false); setAccounts((cur) => cur.filter((_, j) => j !== i)); }}>Remove</TextButton>
                          )}
                        </span>
                      </td>
                    </tr>
                    {deleting === a.id && (
                      <tr>
                        <td colSpan={6} className="pb-4 pt-1 border-b border-rule">
                          <DeleteConfirm
                            name={config.accounts.find((x) => x.id === a.id)?.name ?? a.name}
                            trades={u.trades}
                            payouts={u.payouts}
                            onCancel={() => setDeleting(null)}
                            onConfirm={() => deletePermanently(a.id)}
                          />
                        </td>
                      </tr>
                    )}
                  </AccountRow>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2">
          <Button onClick={() => addAccount()}>Add account</Button>
          {unknownIds.map((id) => (
            <span key={id} className="text-warn">
              {(() => { const n = usage.get(id)?.trades ?? 0; return `${n} trade${n === 1 ? '' : 's'} use${n === 1 ? 's' : ''} an account with no definition (${id}).`; })()}{' '}
              <TextButton onClick={() => addAccount({ id, isNew: false, name: id, type: 'other' })} className="text-fg">Add it back</TextButton>
            </span>
          ))}
        </div>
        <p className="mt-3 text-[12px] text-fg-3 max-w-[720px]">
          Renaming keeps every past trade attached. An account with trades or deposits can be archived: it leaves the trade
          form and filters, and its history still counts. Archived accounts can then be deleted permanently along with their trades.
          {balanceChanged && <span className="text-warn"> Changing a starting balance recalculates past returns.</span>}
        </p>
      </Row>

      <Row title="Risk rules" description="Warnings only. They never block saving a trade.">
        <div className={cx('flex flex-wrap gap-4', shareMode && SHARE_BLUR)}>
          <label className="w-56">
            <span className="block mb-1.5 text-fg-3">Daily max loss $</span>
            <Input type="number" min="0" step="1" value={maxDailyLoss} placeholder="Off" onChange={(e) => { setSaved(false); setMaxDailyLoss(e.target.value); }} />
            <span className="block mt-1 text-[12px] text-fg-3">All accounts combined. Empty means off.</span>
          </label>
          <label className="w-56">
            <span className="block mb-1.5 text-fg-3">Max scalps per account per day</span>
            <Input type="number" min="0" step="1" value={maxScalps} onChange={(e) => { setSaved(false); setMaxScalps(e.target.value); }} />
          </label>
        </div>
      </Row>

      <BenchmarkRow />
      {!LOCAL_MODE && <PublicPageRow />}
      <BackupRow />

      <p className="pt-6 text-[12px] text-fg-3">
        {LOCAL_MODE
          ? `Local setup: data is stored in this browser at ${window.location.host}. Benchmark and backup changes apply right away; Save covers the rows above them.`
          : 'Synced setup: data is stored in your Supabase database. Benchmark and backup changes apply right away; Save covers the rows above them.'}
      </p>
    </Section>
  );
}

function AccountRow({ children }: { children: ReactNode }) {
  return <>{children}</>;
}


function DeleteConfirm({ name, trades, payouts, onCancel, onConfirm }: {
  name: string; trades: number; payouts: number; onCancel: () => void; onConfirm: () => Promise<void>;
}) {
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const match = typed.trim() === name;
  return (
    <div className="border-l-2 border-down pl-4 py-1">
      <p className="text-fg">
        This permanently deletes <b>{name}</b>, its {trades} trade{trades === 1 ? '' : 's'} and {payouts} deposit
        {payouts === 1 ? '' : 's'} or withdrawal{payouts === 1 ? '' : 's'}. Totals and performance are recalculated without them.
        This cannot be undone.
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-4">
        <label className="w-64">
          <span className="sr-only">Type the account name to confirm</span>
          <Input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={`Type ${name} to confirm`} className="h-7" />
        </label>
        <button
          type="button"
          disabled={!match || busy}
          onClick={async () => { setBusy(true); try { await onConfirm(); } finally { setBusy(false); } }}
          className="h-7 px-3 bg-down text-black font-medium disabled:opacity-40 disabled:cursor-not-allowed"
        >{busy ? 'Deleting...' : 'Delete permanently'}</button>
        <TextButton onClick={onCancel}>Cancel</TextButton>
      </div>
    </div>
  );
}
