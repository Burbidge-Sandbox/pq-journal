import { describe, expect, it } from 'vitest';
import {
  GLOBAL_LOCK_MS,
  GLOBAL_MAX_FAILURES,
  IP_BASE_LOCK_MS,
  IP_MAX_FAILURES,
  IP_MAX_LOCK_MS,
  IP_WINDOW_MS,
  emptyLockout,
  lockedFor,
  lockoutMessage,
  normalizeLockout,
  recordFailure,
  recordSuccess,
  type LockoutState,
} from './loginLimiter.js';

const T0 = Date.UTC(2026, 11, 15, 12);
const MIN = 60_000;

function fail(state: LockoutState, ip: string, times: number, now = T0): LockoutState {
  let s = state;
  for (let i = 0; i < times; i++) s = recordFailure(s, ip, now);
  return s;
}

describe('per-IP lockout', () => {
  it('allows 4 wrong passwords, locks on the 5th for 15 minutes', () => {
    const four = fail(emptyLockout(), '1.1.1.1', IP_MAX_FAILURES - 1);
    expect(lockedFor(four, '1.1.1.1', T0)).toBe(0);
    const five = recordFailure(four, '1.1.1.1', T0);
    expect(lockedFor(five, '1.1.1.1', T0)).toBe(IP_BASE_LOCK_MS);
    expect(lockedFor(five, '1.1.1.1', T0 + IP_BASE_LOCK_MS)).toBe(0);
  });

  it('only locks the IP that guessed', () => {
    const s = fail(emptyLockout(), '1.1.1.1', IP_MAX_FAILURES);
    expect(lockedFor(s, '2.2.2.2', T0)).toBe(0);
  });

  it('forgets slow failures spread past the 15-minute window', () => {
    let s = emptyLockout();
    for (let i = 0; i < 10; i++) s = recordFailure(s, '1.1.1.1', T0 + i * (IP_WINDOW_MS / 2 + MIN));
    expect(lockedFor(s, '1.1.1.1', T0 + 10 * IP_WINDOW_MS)).toBe(0);
  });

  it('doubles each repeat lockout, capped at 24 hours', () => {
    let s = emptyLockout();
    let now = T0;
    const waits: number[] = [];
    for (let round = 0; round < 10; round++) {
      s = fail(s, '1.1.1.1', IP_MAX_FAILURES, now);
      const w = lockedFor(s, '1.1.1.1', now);
      waits.push(w);
      now += w;
    }
    expect(waits.slice(0, 3)).toEqual([IP_BASE_LOCK_MS, 2 * IP_BASE_LOCK_MS, 4 * IP_BASE_LOCK_MS]);
    expect(Math.max(...waits)).toBe(IP_MAX_LOCK_MS);
  });

  it('a correct password clears that IP', () => {
    const s = fail(emptyLockout(), '1.1.1.1', IP_MAX_FAILURES - 1);
    const cleared = recordSuccess(s, '1.1.1.1');
    expect(cleared.ips['1.1.1.1']).toBeUndefined();
    expect(lockedFor(recordFailure(cleared, '1.1.1.1', T0), '1.1.1.1', T0)).toBe(0);
  });
});

describe('journal-wide lockout', () => {
  it('locks everyone for an hour after 20 failures from rotating IPs', () => {
    let s = emptyLockout();
    for (let i = 0; i < GLOBAL_MAX_FAILURES; i++) s = recordFailure(s, `10.0.0.${i}`, T0 + i * 1000);
    const at = T0 + (GLOBAL_MAX_FAILURES - 1) * 1000;
    expect(lockedFor(s, '99.99.99.99', at)).toBe(GLOBAL_LOCK_MS);
  });

  it('does not lock when failures are spread over more than an hour', () => {
    let s = emptyLockout();
    for (let i = 0; i < GLOBAL_MAX_FAILURES * 2; i++) s = recordFailure(s, `10.0.0.${i}`, T0 + i * 4 * MIN);
    expect(lockedFor(s, '99.99.99.99', T0 + GLOBAL_MAX_FAILURES * 8 * MIN)).toBe(0);
  });
});

describe('stored state', () => {
  it('reads garbage or nothing as an empty state', () => {
    expect(normalizeLockout(null)).toEqual(emptyLockout());
    expect(normalizeLockout('x')).toEqual(emptyLockout());
    expect(normalizeLockout({ ips: { a: null }, global: { fails: 'x' } })).toEqual(emptyLockout());
  });

  it('round-trips through JSON', () => {
    const s = fail(emptyLockout(), '1.1.1.1', 3);
    expect(normalizeLockout(JSON.parse(JSON.stringify(s)))).toEqual(s);
  });

  it('stays bounded when sprayed from thousands of IPs', () => {
    let s = emptyLockout();
    for (let i = 0; i < 2000; i++) s = recordFailure(s, `ip-${i}`, T0 + i);
    expect(Object.keys(s.ips).length).toBeLessThanOrEqual(500);
    expect(s.ips['ip-1999']).toBeDefined();
  });
});

describe('lockoutMessage', () => {
  it('rounds up to readable units', () => {
    expect(lockoutMessage(30_000)).toBe('Too many attempts. Try again in 1 minute.');
    expect(lockoutMessage(15 * MIN)).toBe('Too many attempts. Try again in 15 minutes.');
    expect(lockoutMessage(24 * 60 * MIN)).toBe('Too many attempts. Try again in 24 hours.');
  });
});
