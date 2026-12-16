import { useEffect, useMemo, useState } from 'react';
import { useTradeJournal } from '@/features/journal/useTradeJournal';
import { useFxRate } from '@/features/accounts/useFxRate';
import { PerformanceSection } from '@/features/performance/PerformanceSection';
import { TradingStats } from '@/features/performance/TradingStats';
import { AccountBalances } from '@/features/accounts/AccountBalances';
import { TradeCalendar } from '@/features/trades/TradeCalendar';
import { TradeLog } from '@/features/trades/TradeLog';
import { TradeForm } from '@/features/trades/TradeForm';
import { SettingsPage } from '@/features/settings/SettingsPage';
import { CashFlowDialog } from '@/features/accounts/CashFlowDialog';
import { DemonFinder } from '@/features/trades/DemonFinder';
import { PropFirms } from '@/features/prop/PropFirms';
import { usePropFirms } from '@/features/prop/usePropFirms';
import { Breakdown } from '@/features/trades/Breakdown';
import { ExportImageDialog } from '@/features/export/ExportImageDialog';
import { useUndoToast } from '@/ui/useUndoToast';
import { UndoToast } from '@/ui/UndoToast';
import { setFilterKey, type TradeFilter } from '@/features/trades/filters';
import { fmtUsd } from '@/lib/format';
import type { Payout, Trade, TradeDraft } from '@/types/journal';
import { accountCapitalLookup, buildDailyReturns } from '@/features/performance/metrics';
import { activeAccounts } from '@/features/accounts/accounts';
import { useShareMode } from '@/features/share-mode/context';
import { JOURNAL_NAME_KEY } from '@/features/settings/journalName';
import { ShareModeToggle } from '@/features/share-mode/ShareModeProvider';
import { PrimaryButton, Section } from '@/ui/primitives';
import { cx } from '@/ui/classes';
import { LOCAL_MODE } from '@/lib/mode';
import { useHyperliquidSync } from '@/features/hyperliquid/useHyperliquidSync';
import { SyncHyperliquidButton } from '@/features/hyperliquid/SyncHyperliquidButton';

// Page order: overview first (performance), then accounts and prop firms, then
// the journal itself (demons, breakdown, calendar, individual trades).
const SECTIONS = [
  { id: 'journal-performance', label: 'Performance' },
  { id: 'journal-accounts', label: 'Accounts' },
  { id: 'journal-prop', label: 'Prop' },
  { id: 'journal-trades', label: 'Journal' },
] as const;

type View = 'journal' | 'settings';

function todayLocal(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function JournalPage() {
  const journal = useTradeJournal();
  const fx = useFxRate(journal.config.homeCurrency);
  const prop = usePropFirms();
  const [view, setView] = useState<View>('journal');
  const [settingsNotice, setSettingsNotice] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<Trade | null>(null);
  const [showPayouts, setShowPayouts] = useState(false);
  const [showExport, setShowExport] = useState(false);
  const [filter, setFilter] = useState<TradeFilter>({});
  const undo = useUndoToast();
  const { shareMode } = useShareMode();
  // Hyperliquid import: synced mode only (it needs the server). Auto-syncs once the journal has loaded.
  const hl = useHyperliquidSync(!LOCAL_MODE && !journal.loading, async (c) => {
    if (c.accountCreated) await journal.reloadConfig();
    await journal.refresh();
  });

  const active = activeAccounts(journal.config);
  const journalName = journal.config.name;

  // Browser tab title, and a copy for the sign-in screen (shown before settings load).
  useEffect(() => {
    document.title = journalName;
    try { localStorage.setItem(JOURNAL_NAME_KEY, journalName); } catch { /* blocked */ }
  }, [journalName]);

  const dayReturns = useMemo(
    () => new Map(buildDailyReturns(journal.trades, journal.payouts, journal.config, [], todayLocal()).map((r) => [r.date, r.ret])),
    [journal.trades, journal.payouts, journal.config],
  );
  const capitalAt = useMemo(
    () => accountCapitalLookup(journal.trades, journal.payouts, journal.config),
    [journal.trades, journal.payouts, journal.config],
  );

  // Setups used before, most recent first (trades arrive newest first).
  const knownSetups = useMemo(
    () => [...new Set(journal.trades.map((t) => t.setup?.trim()).filter((s): s is string => !!s))],
    [journal.trades],
  );
  // New trades default to the account used most recently, if it is still active.
  const defaultAccount = useMemo(() => {
    const last = journal.trades.find((t) => active.some((a) => a.id === t.account))?.account;
    return last ?? active[0]?.id ?? '';
  }, [journal.trades, active]);

  const dayPnL = (date: string) => journal.dailyPnL.get(date)?.pnl ?? 0;
  const maxDailyLoss = journal.config.maxDailyLoss;
  const lossLimitHit = maxDailyLoss != null && dayPnL(todayLocal()) <= -maxDailyLoss;

  function openSettings(notice: string | null = null) {
    setSettingsNotice(notice);
    setView('settings');
    document.getElementById('journal-scroll')?.scrollTo({ top: 0 });
  }

  function openAddTrade() {
    if (active.length === 0) {
      openSettings('Add the exchange you trade on before logging a trade.');
      return;
    }
    setEditing(null);
    setShowForm(true);
  }

  async function handleAdd(draft: TradeDraft) {
    if (editing) {
      await journal.editTrade(editing.id, draft);
      setEditing(null);
    } else {
      await journal.addTrade(draft);
    }
    setShowForm(false);
  }

  function handleEdit(t: Trade) {
    setEditing(t);
    setShowForm(true);
  }

  function handleCancel() {
    setShowForm(false);
    setEditing(null);
  }

  function deleteTrade(t: Trade) {
    journal.removeTrade(t.id);
    undo.offer(`Deleted ${t.asset} ${t.trade_type} from ${t.trade_date}`, () => journal.undoRemoveTrade(t.id));
  }

  function deletePayout(p: Payout) {
    const index = journal.payouts.findIndex((x) => x.id === p.id);
    journal.removePayout(p.id);
    const amount = shareMode ? '' : ` ${fmtUsd(p.amount, { signed: true })}`;
    undo.offer(`Deleted${amount} entry from ${p.date}`, () => journal.restorePayout(p, index));
  }

  function resetDemons() {
    const before = journal.demons;
    journal.resetDemons();
    undo.offer('Demon counts reset', () => journal.restoreDemons(before));
  }

  function jumpTo(id: string) {
    if (view !== 'journal') {
      setView('journal');
      requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView({ block: 'start' }));
      return;
    }
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  return (
    <div id="journal-scroll" className="h-full overflow-y-auto">
      {/* Top bar: brand, section jumps, share mode, settings, primary action */}
      <header className="sticky top-0 z-30 bg-bg border-b border-rule">
        <div className="max-w-[1320px] mx-auto px-4 sm:px-6 h-12 flex items-center gap-4 sm:gap-7 whitespace-nowrap">
          <button type="button" onClick={() => jumpTo('journal-performance')} className="min-w-0 truncate text-[14px] font-bold tracking-[-0.01em]">
            {journalName}
          </button>
          <nav className="hidden md:flex gap-5 self-stretch" aria-label="Journal sections">
            {SECTIONS.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => jumpTo(s.id)}
                className="text-fg-3 hover:text-fg border-b-2 border-transparent pt-0.5"
              >{s.label}</button>
            ))}
          </nav>
          <div className="ml-auto flex shrink-0 items-center gap-4 sm:gap-5">
            {journal.loading && <span className="text-fg-3">Loading...</span>}
            <button
              type="button"
              onClick={() => { setView('journal'); setShowExport(true); }}
              className="hidden sm:inline text-fg-2 hover:text-fg"
            >Export image</button>
            <ShareModeToggle />
            <button
              type="button"
              onClick={() => (view === 'settings' ? setView('journal') : openSettings())}
              aria-pressed={view === 'settings'}
              className={cx('self-stretch border-b-2 pt-0.5', view === 'settings' ? 'text-fg border-accent' : 'text-fg-2 hover:text-fg border-transparent')}
            >Setup</button>
            <PrimaryButton onClick={openAddTrade}>Add trade</PrimaryButton>
          </div>
        </div>
      </header>

      <div className="max-w-[1320px] mx-auto px-4 sm:px-6 pb-12">
        {journal.error && (
          <p role="alert" className="mt-4 py-2.5 border-y border-down text-down">{journal.error}</p>
        )}
        {lossLimitHit && view === 'journal' && (
          <p role="status" className="mt-4 py-2.5 border-y border-down text-down">Daily max loss hit. Done for today.</p>
        )}

        {view === 'settings' ? (
          <div className="pt-8">
            <SettingsPage
              config={journal.config}
              trades={journal.trades}
              payouts={journal.payouts}
              notice={settingsNotice}
              onSave={journal.updateConfig}
              onDeleteAccount={journal.deleteAccountPermanently}
              onBack={() => setView('journal')}
              onAddTrade={() => { setView('journal'); openAddTrade(); }}
            />
          </div>
        ) : (
          <div className="space-y-12 pt-8">
            <div id="journal-performance" className="scroll-mt-16">
              <PerformanceSection
                trades={journal.trades}
                payouts={journal.payouts}
                config={journal.config}
                afterKpis={
                  <TradingStats
                    stats={journal.stats}
                    trades={journal.trades}
                    payouts={journal.payouts}
                    config={journal.config}
                  />
                }
              />
            </div>

            <div id="journal-accounts" className="scroll-mt-16">
              <AccountBalances
                stats={journal.stats}
                config={journal.config}
                fx={fx}
                onManageCashFlow={() => setShowPayouts(true)}
                onOpenSettings={() => openSettings()}
              />
            </div>

            <div id="journal-prop" className="scroll-mt-16">
              <PropFirms prop={prop} />
            </div>

            <div id="journal-trades" className="scroll-mt-16 space-y-12">
            <DemonFinder
              demons={journal.demons}
              onSetCount={journal.setDemonCount}
              onReset={resetDemons}
            />

            <Breakdown trades={journal.trades} config={journal.config} filter={filter} onFilterChange={setFilter} />

              <Section title="Journal" actions={LOCAL_MODE ? undefined : <SyncHyperliquidButton hl={hl} />}>
                <div className="grid grid-cols-1 lg:grid-cols-[minmax(320px,380px)_1fr] gap-10 items-start">
                  <TradeCalendar
                    dailyPnL={journal.dailyPnL}
                    dayReturns={dayReturns}
                    selectedDay={filter.day ?? null}
                    maxDailyLoss={maxDailyLoss}
                    onSelectDay={(d) => setFilter((cur) => setFilterKey(cur, 'day', cur.day === d ? undefined : d))}
                  />
                  <TradeLog
                    trades={journal.trades}
                    config={journal.config}
                    capitalAt={capitalAt}
                    filter={filter}
                    onFilterChange={setFilter}
                    onEdit={handleEdit}
                    onDelete={deleteTrade}
                  />
                </div>
              </Section>
            </div>
          </div>
        )}
      </div>

      {showForm && (
        <TradeForm
          initial={editing ?? undefined}
          config={journal.config}
          defaultAccount={defaultAccount}
          maxScalpsPerDay={journal.config.maxScalpsPerDay}
          scalpsForDay={journal.scalpsForDay}
          knownSetups={knownSetups}
          dayPnL={dayPnL}
          maxDailyLoss={maxDailyLoss}
          onSubmit={handleAdd}
          onCancel={handleCancel}
        />
      )}

      {showPayouts && (
        <CashFlowDialog
          payouts={journal.payouts}
          config={journal.config}
          onAdd={journal.addPayout}
          onRemove={deletePayout}
          onClose={() => setShowPayouts(false)}
        />
      )}


      {showExport && <ExportImageDialog journalName={journalName} onClose={() => setShowExport(false)} />}

      <UndoToast toast={undo.toast} onUndo={undo.runUndo} />
    </div>
  );
}
