import { describe, expect, it } from 'vitest';
import { attemptLogin, passwordMatches, type LockoutStore } from './auth.js';
import { emptyLockout, type LockoutState } from './_lib/loginLimiter.js';

const PASSWORD = 'correct-horse-battery-staple';
const T0 = Date.UTC(2026, 11, 15, 12);

function store(initial: LockoutState = emptyLockout()) {
  let state = initial;
  let saves = 0;
  const s: LockoutStore & { saves: () => number; state: () => LockoutState } = {
    load: async () => state,
    save: async (next) => { state = next; saves++; },
    saves: () => saves,
    state: () => state,
  };
  return s;
}

describe('passwordMatches', () => {
  it('compares exactly, any length', () => {
    expect(passwordMatches(PASSWORD, PASSWORD)).toBe(true);
    expect(passwordMatches(PASSWORD.slice(0, -1), PASSWORD)).toBe(false);
    expect(passwordMatches('', PASSWORD)).toBe(false);
    expect(passwordMatches(PASSWORD + 'x', PASSWORD)).toBe(false);
  });
});

describe('attemptLogin', () => {
  it('lets the right password in', async () => {
    expect((await attemptLogin(PASSWORD, PASSWORD, '1.1.1.1', store(), T0)).status).toBe(200);
  });

  it('says wrong password 4 times, then locks with Retry-After', async () => {
    const s = store();
    for (let i = 0; i < 4; i++) {
      expect(await attemptLogin('guess', PASSWORD, '1.1.1.1', s, T0)).toEqual({ status: 401, error: 'Wrong password' });
    }
    const fifth = await attemptLogin('guess', PASSWORD, '1.1.1.1', s, T0);
    expect(fifth.status).toBe(429);
    expect(fifth.error).toBe('Too many attempts. Try again in 15 minutes.');
    expect(fifth.retryAfterSec).toBe(15 * 60);
  });

  it('refuses even the right password while locked, and records nothing', async () => {
    const s = store();
    for (let i = 0; i < 5; i++) await attemptLogin('guess', PASSWORD, '1.1.1.1', s, T0);
    const saves = s.saves();
    const r = await attemptLogin(PASSWORD, PASSWORD, '1.1.1.1', s, T0 + 60_000);
    expect(r.status).toBe(429);
    expect(s.saves()).toBe(saves);
  });

  it('works again once the lock expires, and success clears the count', async () => {
    const s = store();
    for (let i = 0; i < 5; i++) await attemptLogin('guess', PASSWORD, '1.1.1.1', s, T0);
    const later = T0 + 15 * 60_000;
    expect((await attemptLogin(PASSWORD, PASSWORD, '1.1.1.1', s, later)).status).toBe(200);
    expect(s.state().ips['1.1.1.1']).toBeUndefined();
  });

  it('another IP can still sign in while one is locked', async () => {
    const s = store();
    for (let i = 0; i < 5; i++) await attemptLogin('guess', PASSWORD, '6.6.6.6', s, T0);
    expect((await attemptLogin(PASSWORD, PASSWORD, '1.1.1.1', s, T0)).status).toBe(200);
  });

  it('a missing password counts as a wrong one', async () => {
    expect((await attemptLogin(null, PASSWORD, '1.1.1.1', store(), T0)).status).toBe(401);
  });
});
