import { afterEach, describe, expect, it, vi } from 'vitest';
import handler, { cronAuthorized, cronSecret, MIN_SECRET_LENGTH } from './cron-sync.js';
import type { VercelRequest, VercelResponse } from './_lib/http.js';
import { fakeBackend } from './_lib/testing/fakeBackend.js';

const SECRET = 'a'.repeat(64);

function mockRes() {
  const r = { statusCode: 200, headers: {} as Record<string, string>, body: undefined as unknown };
  const res = {
    setHeader(k: string, v: string) { r.headers[k.toLowerCase()] = v; return res; },
    status(c: number) { r.statusCode = c; return res; },
    json(b: unknown) { r.body = b; return res; },
  };
  return { res: res as unknown as VercelResponse, r };
}
const req = (method: string, authorization?: string) =>
  ({ method, query: {}, headers: authorization ? { authorization } : {}, socket: {} }) as unknown as VercelRequest;

describe('cronSecret', () => {
  it('is off when unset or too short', () => {
    expect(cronSecret({})).toBeNull();
    expect(cronSecret({ CRON_SECRET: 'short' })).toBeNull();
    expect(cronSecret({ CRON_SECRET: 'x'.repeat(MIN_SECRET_LENGTH - 1) })).toBeNull();
    expect(cronSecret({ CRON_SECRET: ` ${SECRET} ` })).toBe(SECRET);
  });
});

describe('cronAuthorized', () => {
  it('accepts only the exact bearer secret', () => {
    expect(cronAuthorized(`Bearer ${SECRET}`, SECRET)).toBe(true);
    expect(cronAuthorized(`Bearer ${SECRET}x`, SECRET)).toBe(false);
    expect(cronAuthorized(`Bearer ${SECRET.slice(1)}`, SECRET)).toBe(false);
    expect(cronAuthorized(SECRET, SECRET)).toBe(false);
    expect(cronAuthorized('Bearer ', SECRET)).toBe(false);
    expect(cronAuthorized(undefined, SECRET)).toBe(false);
    expect(cronAuthorized(['Bearer', SECRET], SECRET)).toBe(false);
  });
});

describe('/api/cron-sync', () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

  it('does not exist without CRON_SECRET', async () => {
    vi.stubEnv('CRON_SECRET', '');
    const { res, r } = mockRes();
    await handler(req('GET', `Bearer ${SECRET}`), res);
    expect(r.statusCode).toBe(404);
  });

  it('refuses a missing or wrong secret before touching the database', async () => {
    vi.stubEnv('CRON_SECRET', SECRET);
    vi.stubEnv('SUPABASE_URL', '');
    for (const auth of [undefined, 'Bearer nope', `Bearer ${'b'.repeat(64)}`]) {
      const { res, r } = mockRes();
      await handler(req('GET', auth), res);
      expect(r.statusCode).toBe(401);
      expect(r.headers['cache-control']).toBe('no-store');
    }
  });

  it('refuses other methods', async () => {
    vi.stubEnv('CRON_SECRET', SECRET);
    const { res, r } = mockRes();
    await handler(req('DELETE', `Bearer ${SECRET}`), res);
    expect(r.statusCode).toBe(405);
  });

  it('with the right secret but no config, says so without detail', async () => {
    vi.stubEnv('CRON_SECRET', SECRET);
    vi.stubEnv('SUPABASE_URL', '');
    vi.stubEnv('HL_WALLET', '');
    const { res, r } = mockRes();
    await handler(req('GET', `Bearer ${SECRET}`), res);
    expect(r.statusCode).toBe(500);
    expect(r.body).toEqual({ error: 'Sync is not configured' });
  });

  it('with the right secret, runs the import and returns counts only', async () => {
    const wallet = '0x' + 'ab'.repeat(20);
    const be = fakeBackend();
    vi.stubGlobal('fetch', be.fetch);
    vi.stubEnv('CRON_SECRET', SECRET);
    vi.stubEnv('SUPABASE_URL', be.db.url);
    vi.stubEnv('SUPABASE_ANON_KEY', 'test');
    vi.stubEnv('HL_WALLET', wallet);
    const { res, r } = mockRes();
    await handler(req('GET', `Bearer ${SECRET}`), res);
    expect(r.statusCode).toBe(200);
    expect(r.body).toMatchObject({ ok: true, inserted: 0, accountCreated: true });
    expect(JSON.stringify(r.body)).not.toContain(wallet);
    expect(be.hlRequests.length).toBeGreaterThan(0);
  });
});
