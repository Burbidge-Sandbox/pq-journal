/**
 * Hyperliquid auto-import.
 *
 * POST /api/hl-sync  { mode?: 'auto' | 'manual' }  → counts only, e.g.
 *   { ok: true, inserted: 2, updated: 1, unchanged: 5, open: 1, ignoredFills: 0, accountCreated: false }
 *   { ok: true, skipped: 'throttled' }   (mode 'auto', synced under 5 minutes ago)
 *
 * Reads fills from the last sync onward (from the oldest still-open trade, so
 * its earlier fills are regrouped), groups them into round trips
 * (api/_lib/hlTrades.ts) and upserts on hl_key. Hand edits survive: see
 * mergeImported. The wallet (HL_WALLET) stays on the server: it is never in a
 * response, an error or a log line.
 *
 * Needs supabase/migrations/2026-12-15-hyperliquid-import.sql.
 */

import type { VercelRequest, VercelResponse } from './_lib/http.js';
import { requireAuth } from './_lib/auth.js';
import { errorMessage, supabaseConfig, USER_ID, type SupabaseConfig } from './_lib/supabase.js';
import { readSetting, writeSetting } from './_lib/settingsStore.js';
import { fetchFills, fetchFunding, fetchHistoricalOrders, walletFromEnv } from './_lib/hyperliquid.js';
import {
  denverMidnight,
  findEntryStop,
  fundingFor,
  groupFills,
  HL_ACCOUNT_ID,
  mergeImported,
  toImportedRow,
  type ImportedRow,
  type StoredRow,
} from './_lib/hlTrades.js';

export const SYNC_STATE_KEY = 'hl-sync-state';
const CONFIG_KEY = 'journal-config-v2';
export const AUTO_SYNC_MIN_MS = 5 * 60_000;

export interface SyncState {
  lastFillTime: number | null;   // newest fill imported
  resumeFrom: number | null;     // first fill of the oldest trade still open
  lastSyncAt: number | null;
}

export interface SyncEnv {
  defaultRisk: number;
  startDate: string;             // YYYY-MM-DD, Denver; earlier fills are ignored
  startingBalance: number;       // for the account created on first sync
}

export interface SyncCounts {
  ok: true;
  skipped?: 'throttled';
  inserted: number;
  updated: number;
  unchanged: number;
  open: number;
  ignoredFills: number;
  accountCreated: boolean;
}

export function syncEnv(env: NodeJS.ProcessEnv = process.env): SyncEnv {
  const risk = Number(env.HL_DEFAULT_RISK_USD);
  const balance = Number(env.HL_START_BALANCE);
  const start = env.HL_START_DATE?.trim();
  return {
    defaultRisk: Number.isFinite(risk) && risk > 0 ? risk : 100,
    startDate: start && /^\d{4}-\d{2}-\d{2}$/.test(start) ? start : '2026-12-15',
    startingBalance: env.HL_START_BALANCE && Number.isFinite(balance) && balance >= 0 ? balance : 9999.8,
  };
}

/** Where this run starts reading fills (ms). */
export function syncStartTime(state: SyncState | null, cutoff: number): number {
  const from = state?.resumeFrom ?? (state?.lastFillTime != null ? state.lastFillTime + 1 : cutoff);
  return Math.max(from, cutoff);
}

/** Make sure Setup > Accounts has the Hyperliquid account. True when it was added. */
async function ensureAccount(db: SupabaseConfig, env: SyncEnv, fetchImpl: typeof fetch): Promise<boolean> {
  const cfg = await readSetting<Record<string, unknown>>(db, CONFIG_KEY, fetchImpl);
  const accounts = Array.isArray(cfg?.accounts) ? (cfg!.accounts as Array<{ id?: unknown }>) : [];
  if (accounts.some((a) => a?.id === HL_ACCOUNT_ID)) return false;
  const account = { id: HL_ACCOUNT_ID, name: 'Hyperliquid', type: 'perps', startingBalance: env.startingBalance, archived: false };
  const next = cfg
    ? { ...cfg, accounts: [...accounts, account] }
    // Fresh journal: write the defaults too (a missing homeCurrency would read as the legacy CAD total).
    : { name: 'PQ Journal', accounts: [account], maxScalpsPerDay: 3, maxDailyLoss: null, homeCurrency: null };
  await writeSetting(db, CONFIG_KEY, next, fetchImpl);
  return true;
}

async function existingRows(db: SupabaseConfig, keys: string[], fetchImpl: typeof fetch): Promise<Map<string, StoredRow & { hl_key: string }>> {
  const out = new Map<string, StoredRow & { hl_key: string }>();
  for (let i = 0; i < keys.length; i += 100) {
    const chunk = keys.slice(i, i + 100).map((k) => `"${k.replace(/"/g, '')}"`).join(',');
    const res = await fetchImpl(
      `${db.url}/rest/v1/trades?select=*&user_id=eq.${USER_ID}&hl_key=in.${encodeURIComponent(`(${chunk})`)}`,
      { headers: db.headers },
    );
    if (!res.ok) throw new Error(supabaseHint(await res.text()));
    for (const r of (await res.json()) as Array<StoredRow & { hl_key: string }>) out.set(r.hl_key, r);
  }
  return out;
}

function supabaseHint(text: string): string {
  if (text.includes('PGRST204') || /column .* does not exist/i.test(text) || text.includes('hl_key')) {
    return 'Hyperliquid import needs a one-time database update: run supabase/migrations/2026-12-15-hyperliquid-import.sql in the Supabase SQL editor.';
  }
  return 'Supabase error during Hyperliquid sync';
}

export async function runSync(opts: {
  db: SupabaseConfig;
  wallet: string;
  env: SyncEnv;
  mode: 'auto' | 'manual';
  now?: number;
  fetchImpl?: typeof fetch;
}): Promise<SyncCounts> {
  const { db, wallet, env, mode } = opts;
  const now = opts.now ?? Date.now();
  const fetchImpl = opts.fetchImpl ?? fetch;

  const state = await readSetting<SyncState>(db, SYNC_STATE_KEY, fetchImpl);
  if (mode === 'auto' && state?.lastSyncAt != null && now - state.lastSyncAt < AUTO_SYNC_MIN_MS) {
    return { ok: true, skipped: 'throttled', inserted: 0, updated: 0, unchanged: 0, open: 0, ignoredFills: 0, accountCreated: false };
  }

  const accountCreated = await ensureAccount(db, env, fetchImpl);

  const cutoff = denverMidnight(env.startDate);
  const startTime = syncStartTime(state, cutoff);
  const fills = (await fetchFills(wallet, startTime, fetchImpl)).filter((f) => f.time >= cutoff);
  const { trades, ignoredFills } = groupFills(fills);

  let rows: ImportedRow[] = [];
  if (trades.length) {
    const [orders, funding] = await Promise.all([
      fetchHistoricalOrders(wallet, fetchImpl),
      fetchFunding(wallet, Math.min(...trades.map((t) => t.openTime)), fetchImpl),
    ]);
    rows = trades.map((t) => toImportedRow(t, {
      defaultRisk: env.defaultRisk,
      stop: findEntryStop(t, orders),
      funding: fundingFor(t, funding, now),
    }));
  }

  const stored = await existingRows(db, rows.map((r) => r.hl_key), fetchImpl);
  const inserts: ImportedRow[] = [];
  let updated = 0, unchanged = 0;
  for (const row of rows) {
    const prev = stored.get(row.hl_key);
    if (!prev) { inserts.push(row); continue; }
    const patch = mergeImported(prev, row);
    if (!patch) { unchanged += 1; continue; }
    const res = await fetchImpl(`${db.url}/rest/v1/trades?id=eq.${encodeURIComponent(prev.id)}&user_id=eq.${USER_ID}`, {
      method: 'PATCH',
      headers: { ...db.headers, Prefer: 'return=minimal' },
      body: JSON.stringify({ ...patch, updated_at: new Date(now).toISOString() }),
    });
    if (!res.ok) throw new Error(supabaseHint(await res.text()));
    updated += 1;
  }

  if (inserts.length) {
    // setup, emotion and demons stay empty for you to fill in.
    const res = await fetchImpl(`${db.url}/rest/v1/trades?on_conflict=hl_key`, {
      method: 'POST',
      headers: { ...db.headers, Prefer: 'resolution=ignore-duplicates,return=minimal' },
      body: JSON.stringify(inserts.map((r) => ({ ...r, user_id: USER_ID }))),
    });
    if (!res.ok) throw new Error(supabaseHint(await res.text()));
  }

  const open = trades.filter((t) => t.open);
  const lastFill = fills.length ? fills[fills.length - 1].time : null;
  const prevLast = state?.lastFillTime ?? null;
  const nextState: SyncState = {
    lastFillTime: lastFill == null ? prevLast : Math.max(prevLast ?? lastFill, lastFill),
    resumeFrom: open.length ? Math.min(...open.map((t) => t.openTime)) : null,
    lastSyncAt: now,
  };
  await writeSetting(db, SYNC_STATE_KEY, nextState, fetchImpl);

  return { ok: true, inserted: inserts.length, updated, unchanged, open: open.length, ignoredFills, accountCreated };
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Cache-Control', 'no-store');
  if (!requireAuth(req, res)) return;
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const db = supabaseConfig();
  if (!db) {
    res.status(500).json({ error: 'Supabase env vars not configured' });
    return;
  }
  const wallet = walletFromEnv();
  if (!wallet) {
    res.status(500).json({ error: 'HL_WALLET is not set (or is not a 0x address) in the server env vars' });
    return;
  }

  const mode = (req.body as { mode?: unknown } | undefined)?.mode === 'auto' ? 'auto' : 'manual';
  try {
    res.status(200).json(await runSync({ db, wallet, env: syncEnv(), mode }));
  } catch (error) {
    // Errors from api/_lib never contain the wallet; strip it anyway in case one ever does.
    res.status(500).json({ error: errorMessage(error).split(wallet).join('[wallet]') });
  }
}
