/**
 * Single-password auth flow.
 *
 *   POST   /api/auth   { password }   → 200 + sets cookie / 401 wrong password
 *   GET    /api/auth                  → 200 if cookie valid / 401 otherwise
 *   DELETE /api/auth                  → 200 + clears cookie
 */

import type { VercelRequest, VercelResponse } from './_lib/http.js';
import {
  clearAuthCookie,
  expectedPassword,
  makeToken,
  readCookie,
  setAuthCookie,
  verifyToken,
} from './_lib/auth.js';
import { createHash, timingSafeEqual } from 'crypto';
import {
  LOCKOUT_SETTING_KEY,
  emptyLockout,
  lockedFor,
  lockoutMessage,
  normalizeLockout,
  recordFailure,
  recordSuccess,
  type LockoutState,
} from './_lib/loginLimiter.js';
import { readSetting, writeSetting } from './_lib/settingsStore.js';
import { supabaseConfig } from './_lib/supabase.js';

/** Where the lockout state lives. Supabase in production; memory as a fallback. */
export interface LockoutStore {
  load(): Promise<LockoutState>;
  save(state: LockoutState): Promise<void>;
}

let memoryState: LockoutState = emptyLockout();
export const memoryLockoutStore: LockoutStore = {
  load: async () => memoryState,
  save: async (s) => { memoryState = s; },
};

/** Shared across serverless instances via user_settings; falls back to memory if Supabase is missing or down. */
function lockoutStore(): LockoutStore {
  const db = supabaseConfig();
  if (!db) return memoryLockoutStore;
  return {
    load: async () => {
      try { return normalizeLockout(await readSetting(db, LOCKOUT_SETTING_KEY)); }
      catch { return memoryState; }
    },
    save: async (s) => {
      memoryState = s;
      try { await writeSetting(db, LOCKOUT_SETTING_KEY, s); } catch { /* memory copy still limits this instance */ }
    },
  };
}

/** Constant-time password check (hashing first makes the lengths equal). */
export function passwordMatches(supplied: string, expected: string): boolean {
  const a = createHash('sha256').update(supplied).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}

export function clientIp(req: VercelRequest): string {
  return String(req.headers['x-forwarded-for'] ?? '').split(',')[0].trim() || req.socket?.remoteAddress || 'unknown';
}

/**
 * Checks the lockout, then the password. While locked, the password isn't
 * even compared, so a correct guess during a lockout reveals nothing.
 */
export async function attemptLogin(
  supplied: string | null,
  expected: string,
  ip: string,
  store: LockoutStore,
  now = Date.now(),
): Promise<{ status: 200 | 401 | 429; error?: string; retryAfterSec?: number }> {
  const state = await store.load();
  const wait = lockedFor(state, ip, now);
  if (wait > 0) return { status: 429, error: lockoutMessage(wait), retryAfterSec: Math.ceil(wait / 1000) };

  if (supplied && passwordMatches(supplied, expected)) {
    const next = recordSuccess(state, ip);
    if (next !== state) await store.save(next);
    return { status: 200 };
  }

  const next = recordFailure(state, ip, now);
  await store.save(next);
  const nowLocked = lockedFor(next, ip, now);
  if (nowLocked > 0) return { status: 429, error: lockoutMessage(nowLocked), retryAfterSec: Math.ceil(nowLocked / 1000) };
  return { status: 401, error: 'Wrong password' };
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Cache-Control', 'no-store');

  if (req.method === 'GET') {
    if (verifyToken(readCookie(req))) {
      res.status(200).json({ authenticated: true });
    } else {
      res.status(401).json({ authenticated: false });
    }
    return;
  }

  if (req.method === 'POST') {
    const expected = expectedPassword();
    if (!expected) {
      res.status(500).json({ error: 'AUTH_PASSWORD not configured' });
      return;
    }
    const supplied = (req.body && typeof req.body === 'object' && typeof (req.body as { password?: unknown }).password === 'string')
      ? (req.body as { password: string }).password
      : null;
    const attempt = await attemptLogin(supplied, expected, clientIp(req), lockoutStore());
    if (attempt.status !== 200) {
      if (attempt.retryAfterSec) res.setHeader('Retry-After', String(attempt.retryAfterSec));
      res.status(attempt.status).json({ error: attempt.error });
      return;
    }
    try {
      setAuthCookie(res, makeToken());
      res.status(200).json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: (err instanceof Error ? err.message : String(err)) ?? 'token signing failed' });
    }
    return;
  }

  if (req.method === 'DELETE') {
    clearAuthCookie(res);
    res.status(200).json({ ok: true });
    return;
  }

  res.status(405).json({ error: 'Method not allowed' });
}
