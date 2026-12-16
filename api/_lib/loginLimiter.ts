/**
 * Lockout for POST /api/auth, so the single password can't be guessed by brute force.
 *
 * Two layers:
 *   - Per IP: 5 wrong passwords within 15 minutes locks that IP for 15 minutes.
 *     Each further lockout within a day doubles the wait, up to 24 hours.
 *   - Whole journal: 20 wrong passwords within an hour, from any mix of IPs,
 *     locks every login for an hour. This stops an attacker who rotates IPs.
 *     It also locks the owner out for that hour; an existing login cookie
 *     keeps working, and deleting the `auth-lockout` row in Supabase clears it.
 *
 * State lives in user_settings (key `auth-lockout`) so every serverless
 * instance shares it. The key is not in /api/settings' allowlist, so the
 * browser can't read or reset it. Pure functions here; api/auth.ts does I/O.
 */

export const LOCKOUT_SETTING_KEY = 'auth-lockout';

export const IP_MAX_FAILURES = 5;
export const IP_WINDOW_MS = 15 * 60_000;
export const IP_BASE_LOCK_MS = 15 * 60_000;
export const IP_MAX_LOCK_MS = 24 * 60 * 60_000;
export const GLOBAL_MAX_FAILURES = 20;
export const GLOBAL_WINDOW_MS = 60 * 60_000;
export const GLOBAL_LOCK_MS = 60 * 60_000;
const FORGET_AFTER_MS = 24 * 60 * 60_000;
const MAX_TRACKED_IPS = 500;

export interface IpEntry {
  fails: number;
  windowStart: number;
  lockedUntil: number;
  /** Lockouts so far; drives the doubling. Forgotten after a quiet day. */
  locks: number;
  lastAt: number;
}

export interface LockoutState {
  ips: Record<string, IpEntry>;
  global: { fails: number; windowStart: number; lockedUntil: number };
}

export function emptyLockout(): LockoutState {
  return { ips: {}, global: { fails: 0, windowStart: 0, lockedUntil: 0 } };
}

/** Accepts whatever was stored (or nothing) and returns a well-formed state. */
export function normalizeLockout(raw: unknown): LockoutState {
  const base = emptyLockout();
  if (!raw || typeof raw !== 'object') return base;
  const r = raw as Partial<LockoutState>;
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  if (r.global && typeof r.global === 'object') {
    base.global = { fails: num(r.global.fails), windowStart: num(r.global.windowStart), lockedUntil: num(r.global.lockedUntil) };
  }
  if (r.ips && typeof r.ips === 'object') {
    for (const [ip, e] of Object.entries(r.ips)) {
      if (!e || typeof e !== 'object') continue;
      base.ips[ip] = { fails: num(e.fails), windowStart: num(e.windowStart), lockedUntil: num(e.lockedUntil), locks: num(e.locks), lastAt: num(e.lastAt) };
    }
  }
  return base;
}

/** Milliseconds until this IP may try again; 0 when it may try now. */
export function lockedFor(state: LockoutState, ip: string, now: number): number {
  const globalWait = state.global.lockedUntil - now;
  const ipWait = (state.ips[ip]?.lockedUntil ?? 0) - now;
  return Math.max(0, globalWait, ipWait);
}

export function recordFailure(state: LockoutState, ip: string, now: number): LockoutState {
  const next = prune(state, now);

  const g = { ...next.global };
  if (now - g.windowStart > GLOBAL_WINDOW_MS) { g.fails = 0; g.windowStart = now; }
  g.fails += 1;
  if (g.fails >= GLOBAL_MAX_FAILURES) { g.lockedUntil = now + GLOBAL_LOCK_MS; g.fails = 0; g.windowStart = now; }
  next.global = g;

  const prev = next.ips[ip];
  const e: IpEntry = prev ? { ...prev } : { fails: 0, windowStart: now, lockedUntil: 0, locks: 0, lastAt: now };
  if (now - e.windowStart > IP_WINDOW_MS) { e.fails = 0; e.windowStart = now; }
  e.fails += 1;
  e.lastAt = now;
  if (e.fails >= IP_MAX_FAILURES) {
    e.locks += 1;
    e.lockedUntil = now + Math.min(IP_BASE_LOCK_MS * 2 ** (e.locks - 1), IP_MAX_LOCK_MS);
    e.fails = 0;
    e.windowStart = now;
  }
  next.ips[ip] = e;
  return capIps(next);
}

/** A correct password clears that IP's count. The global window is left alone. */
export function recordSuccess(state: LockoutState, ip: string): LockoutState {
  if (!state.ips[ip]) return state;
  const ips = { ...state.ips };
  delete ips[ip];
  return { ...state, ips };
}

/** "Too many attempts. Try again in 15 minutes." */
export function lockoutMessage(waitMs: number): string {
  const mins = Math.max(1, Math.ceil(waitMs / 60_000));
  const when = mins >= 120 ? `${Math.ceil(mins / 60)} hours` : mins === 1 ? '1 minute' : `${mins} minutes`;
  return `Too many attempts. Try again in ${when}.`;
}

/** Drops IPs that have been quiet for a day and aren't locked. */
function prune(state: LockoutState, now: number): LockoutState {
  const ips: Record<string, IpEntry> = {};
  for (const [ip, e] of Object.entries(state.ips)) {
    if (e.lockedUntil > now || now - e.lastAt < FORGET_AFTER_MS) ips[ip] = e;
  }
  return { ips, global: state.global };
}

/** Keeps the stored row small if someone sprays from many IPs (the global lock covers them). */
function capIps(state: LockoutState): LockoutState {
  const entries = Object.entries(state.ips);
  if (entries.length <= MAX_TRACKED_IPS) return state;
  entries.sort((a, b) => b[1].lastAt - a[1].lastAt);
  return { ...state, ips: Object.fromEntries(entries.slice(0, MAX_TRACKED_IPS)) };
}
