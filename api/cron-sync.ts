/**
 * Background Hyperliquid sync, for schedulers (no browser, no login cookie).
 *
 * GET or POST /api/cron-sync   Authorization: Bearer <CRON_SECRET>
 *   → { ok: true, inserted, updated, ... } or { ok: true, skipped: 'throttled' }
 *
 * Callers:
 *   - Vercel Cron (vercel.json `crons`, once a day on Hobby). Vercel sends the
 *     CRON_SECRET bearer header by itself when that env var is set.
 *   - .github/workflows/hl-sync.yml, every 15 minutes, with the same secret
 *     stored as a GitHub Actions secret.
 *
 * Off (404) unless CRON_SECRET is set. Runs in 'auto' mode, so it skips when
 * anything synced in the last 5 minutes. Same import as POST /api/hl-sync;
 * the wallet stays on the server and errors return a generic message.
 */

import { createHash, timingSafeEqual } from 'crypto';
import type { VercelRequest, VercelResponse } from './_lib/http.js';
import { supabaseConfig } from './_lib/supabase.js';
import { walletFromEnv } from './_lib/hyperliquid.js';
import { runSync, syncEnv } from './hl-sync.js';

/** Secrets shorter than this are refused, so a weak value can't switch the endpoint on. */
export const MIN_SECRET_LENGTH = 32;

export function cronSecret(env: NodeJS.ProcessEnv = process.env): string | null {
  const s = env.CRON_SECRET?.trim();
  return s && s.length >= MIN_SECRET_LENGTH ? s : null;
}

/** Constant-time check of `Authorization: Bearer <secret>`. */
export function cronAuthorized(header: unknown, secret: string): boolean {
  if (typeof header !== 'string' || !header.startsWith('Bearer ')) return false;
  const a = createHash('sha256').update(header.slice('Bearer '.length).trim()).digest();
  const b = createHash('sha256').update(secret).digest();
  return timingSafeEqual(a, b);
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Cache-Control', 'no-store');

  const secret = cronSecret();
  if (!secret) {
    res.status(404).json({ error: 'Not found' });
    return;
  }
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }
  if (!cronAuthorized(req.headers.authorization, secret)) {
    res.status(401).json({ error: 'Unauthorized' });
    return;
  }

  const db = supabaseConfig();
  const wallet = walletFromEnv();
  if (!db || !wallet) {
    res.status(500).json({ error: 'Sync is not configured' });
    return;
  }

  try {
    res.status(200).json(await runSync({ db, wallet, env: syncEnv(), mode: 'auto' }));
  } catch {
    res.status(500).json({ error: 'Sync failed' });
  }
}
