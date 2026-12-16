/**
 * Cross-device user settings backed by Supabase.
 *
 * GET  /api/settings?key=journal-config-v2 → { value: <jsonb> | null }
 * POST /api/settings                    → body: { key: string, value: <json> }
 *
 * Single-user model: every row is keyed by user_id='default'. The Supabase
 * anon key never leaves the server. Schema: supabase/schema.sql.
 */

import type { VercelRequest, VercelResponse } from './_lib/http.js';
import { requireAuth } from './_lib/auth.js';
import { errorMessage, supabaseConfig, USER_ID } from './_lib/supabase.js';


// journal-config is the pre-v2 format, still read once to migrate.
const ALLOWED_KEYS = new Set([
  'journal-config',
  'journal-config-v2',
  'journal-payouts',
  'journal-demons',
  'journal-prop',
  'journal-public',  // { enabled } for the public page (api/public.ts)
]);

export default async function handler(req: VercelRequest, res: VercelResponse) {
  // User settings must never be cached — a stale read silently reverts edits.
  res.setHeader('Cache-Control', 'no-store, max-age=0');

  if (!requireAuth(req, res)) return;

  const db = supabaseConfig();
  if (!db) {
    res.status(500).json({ error: 'Supabase env vars not configured' });
    return;
  }
  const { url, headers } = db;

  if (req.method === 'GET') {
    const settingKey = req.query.key as string | undefined;
    if (!settingKey || !ALLOWED_KEYS.has(settingKey)) {
      res.status(400).json({ error: `Invalid key. Allowed: ${[...ALLOWED_KEYS].join(', ')}` });
      return;
    }

    try {
      const upstream = await fetch(
        `${url}/rest/v1/user_settings?select=value&user_id=eq.${USER_ID}&key=eq.${settingKey}`,
        { headers }
      );

      if (!upstream.ok) {
        const text = await upstream.text();
        res.status(upstream.status).json({ error: `Supabase error: ${text}` });
        return;
      }

      const rows = (await upstream.json()) as Array<{ value: unknown }>;
      res.status(200).json({ value: rows[0]?.value ?? null });
    } catch (error) {
      res.status(500).json({ error: errorMessage(error) });
    }
    return;
  }

  if (req.method === 'POST') {
    const body = req.body as { key?: string; value?: unknown } | undefined;
    if (!body || typeof body.key !== 'string' || !ALLOWED_KEYS.has(body.key)) {
      res.status(400).json({ error: `Invalid key. Allowed: ${[...ALLOWED_KEYS].join(', ')}` });
      return;
    }
    if (body.value === undefined) {
      res.status(400).json({ error: 'value is required' });
      return;
    }

    try {
      const upstream = await fetch(
        `${url}/rest/v1/user_settings?on_conflict=user_id,key`,
        {
          method: 'POST',
          headers: { ...headers, Prefer: 'resolution=merge-duplicates,return=minimal' },
          body: JSON.stringify({
            user_id: USER_ID,
            key: body.key,
            value: body.value,
            updated_at: new Date().toISOString(),
          }),
        }
      );

      if (!upstream.ok) {
        const text = await upstream.text();
        res.status(upstream.status).json({ error: `Supabase error: ${text}` });
        return;
      }

      res.status(200).json({ ok: true });
    } catch (error) {
      res.status(500).json({ error: errorMessage(error) });
    }
    return;
  }

  res.status(405).json({ error: 'Method not allowed' });
}
