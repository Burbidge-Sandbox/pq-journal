import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  type Account,
  DEFAULT_DEMON_STATE,
  DEFAULT_JOURNAL_CONFIG,
  DEFAULT_JOURNAL_NAME,
  HOME_CURRENCIES,
  MAX_JOURNAL_NAME,
  DEMONS,
  type DemonKey,
  type DemonState,
  type JournalConfig,
  type Payout,
  type Trade,
  type TradeDraft,
} from '@/types/journal';
import { createTrade, deleteAccountTrades, deleteTrade, listTrades, updateTrade } from '@/lib/api/trades';
import { getCloudSetting, setCloudSetting } from '@/lib/api/cloudSettings';
import { allAccountIds, sanitizeAccounts, startingBalanceOf } from '@/features/accounts/accounts';

// v2 stores accounts as an ordered list. v1 (record of starting balances) is
// read once as a fallback and migrated; it is never written again, so an old
// open tab can't overwrite the new format.
const CONFIG_CLOUD_KEY = 'journal-config-v2';
const CONFIG_CLOUD_KEY_V1 = 'journal-config';
const CONFIG_LOCAL_KEY = 'pq-journal-config-v2';
const CONFIG_LOCAL_KEY_V1 = 'pq-journal-config-v1';
const PAYOUTS_CLOUD_KEY = 'journal-payouts';
const PAYOUTS_LOCAL_KEY = 'pq-journal-payouts-v1';
const DEMONS_CLOUD_KEY = 'journal-demons';
const DEMONS_LOCAL_KEY = 'pq-journal-demons-v1';

/** Undo window for trade deletes. The toast shows for UNDO_TOAST_MS, slightly less. */
export const DELETE_DELAY_MS = 8000;

function insertAt<T>(list: readonly T[], item: T, index: number): T[] {
  const next = [...list];
  next.splice(Math.min(Math.max(index, 0), next.length), 0, item);
  return next;
}

const VALID_DEMON_KEYS =new Set<string>(DEMONS.map((d) => d.key));

function loadLocalConfig(): JournalConfig {
  try {
    const raw = localStorage.getItem(CONFIG_LOCAL_KEY) ?? localStorage.getItem(CONFIG_LOCAL_KEY_V1);
    if (!raw) return DEFAULT_JOURNAL_CONFIG;
    const parsed = JSON.parse(raw);
    return mergeConfig(parsed);
  } catch {
    return DEFAULT_JOURNAL_CONFIG;
  }
}

function mergeConfig(partial: unknown): JournalConfig {
  const p = (partial && typeof partial === 'object' ? partial : {}) as Partial<JournalConfig>;
  const accounts = sanitizeAccounts(p.accounts);
  const maxScalpsPerDay =
    typeof p.maxScalpsPerDay === 'number' && Number.isFinite(p.maxScalpsPerDay)
      ? p.maxScalpsPerDay
      : DEFAULT_JOURNAL_CONFIG.maxScalpsPerDay;

  const maxDailyLoss =
    typeof p.maxDailyLoss === 'number' && Number.isFinite(p.maxDailyLoss) && p.maxDailyLoss > 0 ? p.maxDailyLoss : null;
  // The old manual stocks value (config.stocks) is dropped: stocks are now a normal account type.
  const name = typeof p.name === 'string' && p.name.trim() ? p.name.trim().slice(0, MAX_JOURNAL_NAME) : DEFAULT_JOURNAL_NAME;
  // Configs saved before this setting existed always showed a CAD total; keep that.
  const homeCurrency = p.homeCurrency === undefined ? 'CAD'
    : typeof p.homeCurrency === 'string' && (HOME_CURRENCIES as readonly string[]).includes(p.homeCurrency) ? p.homeCurrency
      : null;
  return { name, accounts, maxScalpsPerDay, maxDailyLoss, homeCurrency };
}

function saveLocalConfig(cfg: JournalConfig) {
  try { localStorage.setItem(CONFIG_LOCAL_KEY, JSON.stringify(cfg)); } catch { /* quota */ }
}

function loadLocalPayouts(): Payout[] {
  try {
    const raw = localStorage.getItem(PAYOUTS_LOCAL_KEY);
    if (!raw) return [];
    return sanitizePayouts(JSON.parse(raw));
  } catch {
    return [];
  }
}

function sanitizePayouts(input: unknown): Payout[] {
  if (!Array.isArray(input)) return [];
  return input.flatMap((p): Payout[] => {
    if (!p || typeof p !== 'object') return [];
    const r = p as Record<string, unknown>;
    if (typeof r.id !== 'string') return [];
    if (typeof r.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(r.date)) return [];
    if (typeof r.amount !== 'number' || !Number.isFinite(r.amount)) return [];
    // Keep any account id, even one with no definition, so cash flow is never dropped.
    const account = typeof r.account === 'string' && r.account ? (r.account as Account) : undefined;
    return [{
      id: r.id,
      date: r.date,
      amount: r.amount,
      source: typeof r.source === 'string' ? r.source : '',
      note: typeof r.note === 'string' ? r.note : undefined,
      account,
    }];
  });
}

function saveLocalPayouts(payouts: Payout[]) {
  try { localStorage.setItem(PAYOUTS_LOCAL_KEY, JSON.stringify(payouts)); } catch { /* quota */ }
}

function loadLocalDemons(): DemonState {
  try {
    const raw = localStorage.getItem(DEMONS_LOCAL_KEY);
    if (!raw) return DEFAULT_DEMON_STATE;
    return sanitizeDemons(JSON.parse(raw));
  } catch {
    return DEFAULT_DEMON_STATE;
  }
}

function sanitizeDemons(input: unknown): DemonState {
  if (!input || typeof input !== 'object') return DEFAULT_DEMON_STATE;
  const r = input as Record<string, unknown>;
  const rawCounts = r.counts && typeof r.counts === 'object' ? (r.counts as Record<string, unknown>) : {};
  const counts: Partial<Record<DemonKey, number>> = {};
  for (const [k, v] of Object.entries(rawCounts)) {
    if (!VALID_DEMON_KEYS.has(k)) continue;
    if (typeof v === 'number' && Number.isFinite(v) && v >= 0) {
      counts[k as DemonKey] = Math.floor(v);
    }
  }
  const resetAt = typeof r.resetAt === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.resetAt)
    ? r.resetAt
    : null;
  return { counts, resetAt };
}

function saveLocalDemons(state: DemonState) {
  try { localStorage.setItem(DEMONS_LOCAL_KEY, JSON.stringify(state)); } catch { /* quota */ }
}

// ─── Date helpers (local time, ISO-week) ─────────────────────────────────────

function isoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function todayIso(): string {
  return isoDate(new Date());
}

// Monday as week start, ISO-style.
function startOfWeek(d: Date): Date {
  const out = new Date(d);
  const dow = out.getDay(); // 0=Sun..6=Sat
  const offset = (dow + 6) % 7; // days since Monday
  out.setDate(out.getDate() - offset);
  out.setHours(0, 0, 0, 0);
  return out;
}

function startOfMonth(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), 1);
}

// ─── Public stats shape ──────────────────────────────────────────────────────

export interface AccountStats {
  realizedPnL: number;
  startingBalance: number;
  currentBalance: number;   // startingBalance + realizedPnL + cashFlow
  cashFlow: number;         // sum of account-tagged payouts (deposits + / withdrawals -)
  returnPct: number;        // trading return: realizedPnL / startingBalance
  trades: number;
}

export interface JournalStats {
  byAccount: Record<Account, AccountStats>;
  totalStartingBalance: number;
  totalCurrentBalance: number;   // USD: account balances + payouts not tied to an account
  totalRealizedPnL: number;       // trade-only
  totalReturnPct: number;         // trade-only, vs trade starting balance
  totalCashFlow: number;          // sum of account-tagged deposits/withdrawals across accounts
  payoutsTotal: number;           // spot (untagged) payouts only
  wins: number;
  losses: number;
  be: number;
  winRate: number;        // wins / (wins + losses); 0 if denominator 0
  profitFactor: number;   // Σ wins / |Σ losses|; Infinity if no losses
  todayPnL: number;
  weekPnL: number;
  monthPnL: number;
  weeklyTradeCount: number;
  weeklyProfitFactor: number;
}

export interface DayBucket {
  pnl: number;
  trades: number;
  byAccount: Partial<Record<Account, number>>;
}

export interface UseTradeJournalResult {
  trades: readonly Trade[];
  config: JournalConfig;
  payouts: readonly Payout[];
  demons: DemonState;
  loading: boolean;
  error: string | null;
  stats: JournalStats;
  dailyPnL: ReadonlyMap<string, DayBucket>;
  addTrade: (draft: TradeDraft) => Promise<Trade>;
  editTrade: (id: string, patch: Partial<TradeDraft>) => Promise<Trade>;
  /** Hides the trade now; the server delete runs after DELETE_DELAY_MS unless undone. */
  removeTrade: (id: string) => void;
  undoRemoveTrade: (id: string) => void;
  updateConfig: (next: JournalConfig) => void;
  addPayout: (entry: Omit<Payout, 'id'>) => void;
  removePayout: (id: string) => void;
  restorePayout: (p: Payout, index: number) => void;
  setDemonCount: (key: DemonKey, count: number) => void;
  resetDemons: () => void;
  /** Put demon counts back (Undo after a reset). */
  restoreDemons: (state: DemonState) => void;
  /** Permanently delete an account with all its trades and cash flow. Irreversible. */
  deleteAccountPermanently: (id: Account) => Promise<number>;
  refresh: () => Promise<void>;
  /** Re-read the saved config (the Hyperliquid sync can add its account on the server). */
  reloadConfig: () => Promise<void>;
  scalpsForDay: (account: Account, date: string) => number;
}

// ─── Hook ────────────────────────────────────────────────────────────────────

export function useTradeJournal(): UseTradeJournalResult {
  const [trades, setTrades] = useState<Trade[]>([]);
  const [config, setConfig] = useState<JournalConfig>(() => loadLocalConfig());
  const [payouts, setPayouts] = useState<Payout[]>(() => loadLocalPayouts());
  const [demons, setDemons] = useState<DemonState>(() => loadLocalDemons());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Nothing is written back until the saved values have been read. Writing
  // earlier would push this browser's defaults over the stored settings.
  const loadedRef = useRef(false);

  const refresh = useCallback(async () => {
    setError(null);
    try {
      const list = await listTrades();
      setTrades(list.filter((t) => !pendingDeletesRef.current.has(t.id)));
    } catch (e) {
      setError((e instanceof Error ? e.message : null) ?? 'Failed to load trades');
    }
  }, []);

  // Initial load — trades + cloud config + cloud payouts
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [list, cloudCfg, cloudPayouts, cloudDemons] = await Promise.all([
          listTrades(),
          getCloudSetting<JournalConfig>(CONFIG_CLOUD_KEY).catch(() => null)
            .then(async (v2) => v2 ?? getCloudSetting<JournalConfig>(CONFIG_CLOUD_KEY_V1).catch(() => null)),
          getCloudSetting<unknown>(PAYOUTS_CLOUD_KEY).catch(() => null),
          getCloudSetting<unknown>(DEMONS_CLOUD_KEY).catch(() => null),
        ]);
        if (cancelled) return;
        setTrades(list);
        if (cloudCfg) {
          const merged = mergeConfig(cloudCfg);
          saveLocalConfig(merged);
          setConfig(merged);
        }
        if (cloudPayouts != null) {
          const sanitized = sanitizePayouts(cloudPayouts);
          saveLocalPayouts(sanitized);
          setPayouts(sanitized);
        }
        if (cloudDemons != null) {
          const sanitized = sanitizeDemons(cloudDemons);
          saveLocalDemons(sanitized);
          setDemons(sanitized);
        }
      } catch (e) {
        if (!cancelled) setError((e instanceof Error ? e.message : null) ?? 'Failed to load journal');
      } finally {
        if (!cancelled) {
          loadedRef.current = true;
          setLoading(false);
        }
      }
    })();
    return () => { cancelled = true; };
  }, []);

  // Push config changes to cloud once the initial load is done
  useEffect(() => {
    if (!loadedRef.current) return;
    setCloudSetting(CONFIG_CLOUD_KEY, config).catch((err) => {
      console.warn('[journal] cloud config push failed:', err);
    });
  }, [config]);

  // Push payouts changes to cloud
  useEffect(() => {
    if (!loadedRef.current) return;
    setCloudSetting(PAYOUTS_CLOUD_KEY, payouts).catch((err) => {
      console.warn('[journal] cloud payouts push failed:', err);
    });
  }, [payouts]);

  // Push demon changes to cloud
  useEffect(() => {
    if (!loadedRef.current) return;
    setCloudSetting(DEMONS_CLOUD_KEY, demons).catch((err) => {
      console.warn('[journal] cloud demons push failed:', err);
    });
  }, [demons]);

  const addTrade = useCallback(async (draft: TradeDraft) => {
    const created = await createTrade(draft);
    setTrades((prev) => [created, ...prev]);
    return created;
  }, []);

  const editTrade = useCallback(async (id: string, patch: Partial<TradeDraft>) => {
    const updated = await updateTrade(id, patch);
    setTrades((prev) => prev.map((t) => (t.id === id ? updated : t)));
    return updated;
  }, []);

  // Deletes are deferred: the trade leaves the UI now, the server row is only
  // deleted after the undo window. Undo cancels it, so history is never touched
  // by a mis-click. Leaving the page flushes pending deletes.
  const pendingDeletesRef = useRef(new Map<string, { trade: Trade; index: number; timer: number }>());

  const commitDelete = useCallback((id: string) => {
    const pending = pendingDeletesRef.current.get(id);
    if (!pending) return;
    pendingDeletesRef.current.delete(id);
    window.clearTimeout(pending.timer);
    deleteTrade(id).catch((e: Error) => {
      setTrades((prev) => (prev.some((t) => t.id === id) ? prev : insertAt(prev, pending.trade, pending.index)));
      setError(`Delete failed, trade restored: ${e.message}`);
    });
  }, []);

  const tradesRef = useRef(trades);
  useEffect(() => { tradesRef.current = trades; }, [trades]);

  const removeTrade = useCallback((id: string) => {
    const index = tradesRef.current.findIndex((t) => t.id === id);
    if (index < 0 || pendingDeletesRef.current.has(id)) return;
    const timer = window.setTimeout(() => commitDelete(id), DELETE_DELAY_MS);
    pendingDeletesRef.current.set(id, { trade: tradesRef.current[index], index, timer });
    setTrades((prev) => prev.filter((t) => t.id !== id));
  }, [commitDelete]);

  const undoRemoveTrade = useCallback((id: string) => {
    const pending = pendingDeletesRef.current.get(id);
    if (!pending) return;
    window.clearTimeout(pending.timer);
    pendingDeletesRef.current.delete(id);
    setTrades((prev) => insertAt(prev, pending.trade, pending.index));
  }, []);

  useEffect(() => {
    const pending = pendingDeletesRef.current;
    const flush = () => {
      for (const id of [...pending.keys()]) {
        window.clearTimeout(pending.get(id)!.timer);
        pending.delete(id);
        // keepalive lets the request finish while the page unloads.
        fetch(`/api/trades?id=${encodeURIComponent(id)}`, { method: 'DELETE', keepalive: true }).catch(() => {});
      }
    };
    window.addEventListener('pagehide', flush);
    return () => { window.removeEventListener('pagehide', flush); flush(); };
  }, []);

  const updateConfig = useCallback((next: JournalConfig) => {
    saveLocalConfig(next);
    setConfig(next);
  }, []);

  const addPayout = useCallback((entry: Omit<Payout, 'id'>) => {
    setPayouts((prev) => {
      const next: Payout[] = [
        { ...entry, id: typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `p_${Date.now()}_${Math.random().toString(36).slice(2)}` },
        ...prev,
      ];
      saveLocalPayouts(next);
      return next;
    });
  }, []);

  const removePayout = useCallback((id: string) => {
    setPayouts((prev) => {
      const next = prev.filter((p) => p.id !== id);
      saveLocalPayouts(next);
      return next;
    });
  }, []);

  /** Put a removed payout back (Undo). Keeps its original id. */
  const restorePayout = useCallback((p: Payout, index: number) => {
    setPayouts((prev) => {
      if (prev.some((x) => x.id === p.id)) return prev;
      const next = insertAt(prev, p, index);
      saveLocalPayouts(next);
      return next;
    });
  }, []);

  const setDemonCount = useCallback((key: DemonKey, count: number) => {
    setDemons((prev) => {
      const safe = Math.max(0, Math.floor(count));
      const next: DemonState = {
        counts: { ...prev.counts, [key]: safe },
        resetAt: prev.resetAt,
      };
      saveLocalDemons(next);
      return next;
    });
  }, []);

  const resetDemons = useCallback(() => {
    const next: DemonState = { counts: {}, resetAt: isoDate(new Date()) };
    saveLocalDemons(next);
    setDemons(next);
  }, []);

  const restoreDemons = useCallback((state: DemonState) => {
    saveLocalDemons(state);
    setDemons(state);
  }, []);

  const deleteAccountPermanently = useCallback(async (id: Account) => {
    const deleted = await deleteAccountTrades(id);
    setTrades((prev) => prev.filter((t) => t.account !== id));
    setPayouts((prev) => {
      const next = prev.filter((p) => p.account !== id);
      saveLocalPayouts(next);
      return next;
    });
    setConfig((prev) => {
      const next = { ...prev, accounts: prev.accounts.filter((a) => a.id !== id) };
      saveLocalConfig(next);
      return next;
    });
    return deleted;
  }, []);

  const reloadConfig = useCallback(async () => {
    const cloudCfg = await getCloudSetting<JournalConfig>(CONFIG_CLOUD_KEY).catch(() => null);
    if (!cloudCfg) return;
    const merged = mergeConfig(cloudCfg);
    saveLocalConfig(merged);
    setConfig(merged);
  }, []);

  // ── Derived stats ──────────────────────────────────────────────────────────

  const dailyPnL = useMemo(() => {
    const map = new Map<string, DayBucket>();
    for (const t of trades) {
      const bucket = map.get(t.trade_date) ?? { pnl: 0, trades: 0, byAccount: {} };
      bucket.pnl += t.pnl_usd;
      bucket.trades += 1;
      bucket.byAccount[t.account] = (bucket.byAccount[t.account] ?? 0) + t.pnl_usd;
      map.set(t.trade_date, bucket);
    }
    return map;
  }, [trades]);

  const stats = useMemo<JournalStats>(() => {
    const today = todayIso();
    const weekStart = isoDate(startOfWeek(new Date()));
    const monthStart = isoDate(startOfMonth(new Date()));

    const ids = allAccountIds(config, trades, payouts);
    const byAccount = ids.reduce((acc, a) => {
      const sb = startingBalanceOf(config, a);
      acc[a] = {
        realizedPnL: 0,
        startingBalance: sb,
        currentBalance: sb,
        cashFlow: 0,
        returnPct: 0,
        trades: 0,
      };
      return acc;
    }, {} as Record<Account, AccountStats>);

    let wins = 0, losses = 0, be = 0;
    let grossWin = 0, grossLoss = 0;
    let weekGrossWin = 0, weekGrossLoss = 0;
    let todayPnL = 0, weekPnL = 0, monthPnL = 0;
    let weeklyTradeCount = 0;

    for (const t of trades) {
      byAccount[t.account].realizedPnL += t.pnl_usd;
      byAccount[t.account].trades += 1;

      if (t.result === 'win') wins += 1;
      else if (t.result === 'loss') losses += 1;
      else be += 1;

      if (t.pnl_usd > 0) grossWin += t.pnl_usd;
      else if (t.pnl_usd < 0) grossLoss += -t.pnl_usd;

      if (t.trade_date === today) todayPnL += t.pnl_usd;
      if (t.trade_date >= weekStart) {
        weekPnL += t.pnl_usd;
        weeklyTradeCount += 1;
        if (t.pnl_usd > 0) weekGrossWin += t.pnl_usd;
        else if (t.pnl_usd < 0) weekGrossLoss += -t.pnl_usd;
      }
      if (t.trade_date >= monthStart) monthPnL += t.pnl_usd;
    }

    // Apply account-tagged payouts as cash flow; collect spot (untagged) payouts separately.
    let spotPayoutsTotal = 0;
    for (const p of payouts) {
      if (p.account && byAccount[p.account]) {
        byAccount[p.account].cashFlow += p.amount;
      } else {
        spotPayoutsTotal += p.amount;
      }
    }

    let totalStarting = 0, totalCurrent = 0, totalPnL = 0, totalCashFlow = 0;
    for (const a of ids) {
      const s = byAccount[a];
      s.currentBalance = s.startingBalance + s.realizedPnL + s.cashFlow;
      s.returnPct = s.startingBalance > 0 ? s.realizedPnL / s.startingBalance : 0;
      totalStarting += s.startingBalance;
      totalCurrent += s.currentBalance;
      totalPnL += s.realizedPnL;
      totalCashFlow += s.cashFlow;
    }

    const payoutsTotal = spotPayoutsTotal;

    const decided = wins + losses;
    const winRate = decided > 0 ? wins / decided : 0;
    const profitFactor = grossLoss > 0 ? grossWin / grossLoss : (grossWin > 0 ? Infinity : 0);
    const weeklyProfitFactor = weekGrossLoss > 0 ? weekGrossWin / weekGrossLoss : (weekGrossWin > 0 ? Infinity : 0);

    return {
      byAccount,
      totalStartingBalance: totalStarting,
      totalCurrentBalance: totalCurrent + payoutsTotal,
      totalRealizedPnL: totalPnL,
      totalReturnPct: totalStarting > 0 ? totalPnL / totalStarting : 0,
      totalCashFlow,
      payoutsTotal,
      wins, losses, be,
      winRate,
      profitFactor,
      todayPnL, weekPnL, monthPnL,
      weeklyTradeCount,
      weeklyProfitFactor,
    };
  }, [trades, config, payouts]);

  const scalpsForDay = useCallback((account: Account, date: string) => {
    return trades.reduce((n, t) => (
      t.account === account && t.trade_date === date && t.trade_type === 'scalp' ? n + 1 : n
    ), 0);
  }, [trades]);

  return {
    trades, config, payouts, demons, loading, error,
    stats, dailyPnL,
    addTrade, editTrade, removeTrade, undoRemoveTrade, updateConfig,
    addPayout, removePayout, restorePayout,
    setDemonCount, resetDemons, restoreDemons, deleteAccountPermanently,
    refresh, reloadConfig, scalpsForDay,
  };
}
