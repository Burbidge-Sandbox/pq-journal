/**
 * Public, read-only performance for the /p page.
 *
 * GET /api/public            → PublicPayload (% and R only), no auth
 * GET /api/public?status=1   → { envEnabled, enabled, live }  (signed in only; for Setup)
 *
 * Off unless the env var PUBLIC_PAGE=true. Setup > Public page can also hide
 * it (user_settings 'journal-public' = { enabled: false }) without a redeploy.
 * Only one account is shown: PUBLIC_ACCOUNT (default 'hyperliquid').
 *
 * The payload is built field by field in api/_lib/publicStats.ts. No $ amount,
 * balance, deposit, risk, fee, price, note, emotion, demon, chart link or the
 * wallet is ever selected from the database for this route, let alone returned.
 */

import type { VercelRequest, VercelResponse } from './_lib/http.js';
import { requireAuth } from './_lib/auth.js';
import { supabaseConfig, USER_ID, type SupabaseConfig } from './_lib/supabase.js';
import { readSetting } from './_lib/settingsStore.js';
import { buildPublicPayload, type CashFlowInput, type PublicPayload, type PublicTradeInput } from './_lib/publicStats.js';
import { denverDate, HL_ACCOUNT_ID } from './_lib/hlTrades.js';

export const PUBLIC_SETTING_KEY = 'journal-public';
// The only columns this route reads. Keep in step with PublicTradeInput.
const TRADE_COLUMNS = 'trade_date,asset,direction,result,risk_usd,pnl_usd,setup,position_open';

const RATE_LIMIT = 60;          // requests per IP per window, per server instance
const RATE_WINDOW_MS = 60_000;
const hits = new Map<string, { n: number; reset: number }>();

/** Fixed-window limiter. In memory, so per instance: a speed bump, not a wall (the CDN cache does the heavy lifting). */
export function rateLimited(ip: string, now = Date.now()): boolean {
  if (hits.size > 5000) for (const [k, v] of hits) if (v.reset <= now) hits.delete(k);
  const h = hits.get(ip);
  if (!h || h.reset <= now) { hits.set(ip, { n: 1, reset: now + RATE_WINDOW_MS }); return false; }
  h.n += 1;
  return h.n > RATE_LIMIT;
}

export function publicEnvEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.PUBLIC_PAGE?.trim().toLowerCase() === 'true';
}

function publicAccount(env: NodeJS.ProcessEnv = process.env): string {
  const a = env.PUBLIC_ACCOUNT?.trim();
  return a && /^[a-z0-9][a-z0-9-]{0,39}$/.test(a) ? a : HL_ACCOUNT_ID;
}

async function settingEnabled(db: SupabaseConfig, fetchImpl: typeof fetch): Promise<boolean> {
  const v = await readSetting<{ enabled?: unknown }>(db, PUBLIC_SETTING_KEY, fetchImpl);
  return v?.enabled !== false;
}

export async function loadPublicPayload(db: SupabaseConfig, account: string, today: string, fetchImpl: typeof fetch = fetch): Promise<PublicPayload> {
  const [cfg, payouts, tradesRes] = await Promise.all([
    readSetting<{ accounts?: Array<{ id?: unknown; startingBalance?: unknown }> }>(db, 'journal-config-v2', fetchImpl),
    readSetting<Array<{ date?: unknown; amount?: unknown; account?: unknown }>>(db, 'journal-payouts', fetchImpl),
    fetchImpl(
      `${db.url}/rest/v1/trades?select=${TRADE_COLUMNS}&user_id=eq.${USER_ID}&account=eq.${encodeURIComponent(account)}`,
      { headers: db.headers },
    ),
  ]);
  if (!tradesRes.ok) throw new Error(`Supabase error: HTTP ${tradesRes.status}`);
  const trades = (await tradesRes.json()) as PublicTradeInput[];
  const sb = cfg?.accounts?.find((a) => a?.id === account)?.startingBalance;
  const cash: CashFlowInput[] = (Array.isArray(payouts) ? payouts : []).flatMap((p) =>
    p?.account === account && typeof p.date === 'string' && typeof p.amount === 'number' && Number.isFinite(p.amount)
      ? [{ date: p.date, amount: p.amount }] : []);
  return buildPublicPayload(trades, cash, typeof sb === 'number' && Number.isFinite(sb) ? sb : 0, today);
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'GET') {
    res.setHeader('Cache-Control', 'no-store');
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }
  const db = supabaseConfig();

  if (req.query.status !== undefined) {
    res.setHeader('Cache-Control', 'no-store');
    if (!requireAuth(req, res)) return;
    const envEnabled = publicEnvEnabled();
    let enabled = true;
    try { if (db) enabled = await settingEnabled(db, fetch); } catch { /* treat as default */ }
    res.status(200).json({ envEnabled, enabled, live: envEnabled && enabled && !!db });
    return;
  }

  if (!publicEnvEnabled() || !db) {
    res.setHeader('Cache-Control', 'no-store');
    res.status(404).json({ error: 'Not found' });
    return;
  }

  const ip = String(req.headers['x-forwarded-for'] ?? '').split(',')[0].trim() || req.socket?.remoteAddress || 'unknown';
  if (rateLimited(ip)) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Retry-After', '60');
    res.status(429).json({ error: 'Too many requests' });
    return;
  }

  try {
    if (!(await settingEnabled(db, fetch))) {
      res.setHeader('Cache-Control', 'no-store');
      res.status(404).json({ error: 'Not found' });
      return;
    }
    const payload = await loadPublicPayload(db, publicAccount(), denverDate(Date.now()));
    res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=300, stale-while-revalidate=600');
    res.status(200).json(payload);
  } catch {
    // Nothing from the database error goes out on a public route.
    res.setHeader('Cache-Control', 'no-store');
    res.status(500).json({ error: 'Unavailable' });
  }
}
