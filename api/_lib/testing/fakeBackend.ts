/**
 * Test double for the two outside services the API talks to: Supabase's REST
 * API (only the queries the routes actually make) and Hyperliquid's info
 * endpoint (fixture data, filtered by startTime). Tests and the local preview
 * only; no route imports this.
 */

import type { SupabaseConfig } from '../supabase.js';
import type { HlFill, HlFunding, HlHistoricalOrder } from '../hyperliquid.js';

export interface FakeHl {
  fills: HlFill[];
  funding?: HlFunding[];
  orders?: HlHistoricalOrder[];
  /** Max items per page, like HL's cap. */
  pageSize?: number;
}

export interface FakeBackend {
  db: SupabaseConfig;
  fetch: typeof fetch;
  trades: Array<Record<string, unknown>>;
  settings: Map<string, unknown>;
  hl: FakeHl;
  /** Every request body sent to Hyperliquid. */
  hlRequests: Array<Record<string, unknown>>;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function eq(params: URLSearchParams, key: string): string | null {
  const v = params.get(key);
  return v?.startsWith('eq.') ? v.slice(3) : null;
}

export function fakeBackend(hl: FakeHl = { fills: [] }): FakeBackend {
  const db: SupabaseConfig = { url: 'https://fake.supabase.test', headers: { apikey: 'test' } };
  const trades: Array<Record<string, unknown>> = [];
  const settings = new Map<string, unknown>();
  const hlRequests: Array<Record<string, unknown>> = [];
  let nextId = 1;

  const fake = async (input: Parameters<typeof fetch>[0], init?: RequestInit): Promise<Response> => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const method = init?.method ?? 'GET';
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;

    if (url.hostname === 'api.hyperliquid.xyz') {
      hlRequests.push(body);
      const size = hl.pageSize ?? 2000;
      const page = <T extends { time: number }>(xs: T[] = []) => xs.filter((x) => x.time >= body.startTime).sort((a, b) => a.time - b.time).slice(0, size); // oldest first, like HL
      if (body.type === 'userFillsByTime') return json(page(hl.fills));
      if (body.type === 'userFunding') return json(page(hl.funding));
      if (body.type === 'historicalOrders') return json(hl.orders ?? []);
      return json({ error: 'unknown type' }, 400);
    }

    const p = url.searchParams;
    if (url.pathname === '/rest/v1/user_settings') {
      if (method === 'GET') {
        const key = eq(p, 'key');
        return json(key && settings.has(key) ? [{ value: settings.get(key) }] : []);
      }
      if (method === 'POST') { settings.set(body.key, body.value); return new Response(null, { status: 201 }); }
    }

    if (url.pathname === '/rest/v1/trades') {
      if (method === 'GET') {
        let rows = trades.filter((t) => t.user_id === eq(p, 'user_id'));
        const inList = p.get('hl_key');
        if (inList?.startsWith('in.(')) {
          const keys = new Set(inList.slice(4, -1).split(',').map((k) => k.replace(/^"|"$/g, '')));
          rows = rows.filter((t) => keys.has(String(t.hl_key)));
        }
        const account = eq(p, 'account');
        if (account) rows = rows.filter((t) => t.account === account);
        const select = p.get('select');
        if (select && select !== '*') {
          const cols = select.split(',');
          rows = rows.map((r) => Object.fromEntries(cols.map((c) => [c, r[c] ?? null])));
        }
        return json(rows);
      }
      if (method === 'POST') {
        for (const row of [].concat(body)) {
          const r = row as Record<string, unknown>;
          if (r.hl_key && trades.some((t) => t.hl_key === r.hl_key)) continue; // ignore-duplicates
          trades.push({ setup: null, emotion: null, demons: null, followed_rules: true, ...r, id: `id-${nextId++}` });
        }
        return new Response(null, { status: 201 });
      }
      if (method === 'PATCH') {
        const row = trades.find((t) => t.id === eq(p, 'id'));
        if (!row) return json([], 200);
        Object.assign(row, body);
        return new Response(null, { status: 204 });
      }
    }
    return json({ error: `fake backend: no route for ${method} ${url.pathname}` }, 404);
  };

  return { db, fetch: fake as typeof fetch, trades, settings, hl, hlRequests };
}
