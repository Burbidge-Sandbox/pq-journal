/**
 * Server-side reads and writes of user_settings rows, for routes that need a
 * setting without going through /api/settings (the HL sync cursor, the public
 * page). Same table, same single user.
 */

import { USER_ID, type SupabaseConfig } from './supabase.js';

export async function readSetting<T>(db: SupabaseConfig, key: string, fetchImpl: typeof fetch = fetch): Promise<T | null> {
  const res = await fetchImpl(
    `${db.url}/rest/v1/user_settings?select=value&user_id=eq.${USER_ID}&key=eq.${encodeURIComponent(key)}`,
    { headers: db.headers },
  );
  if (!res.ok) throw new Error(`Supabase error reading ${key}: HTTP ${res.status}`);
  const rows = (await res.json()) as Array<{ value: T }>;
  return rows[0]?.value ?? null;
}

export async function writeSetting(db: SupabaseConfig, key: string, value: unknown, fetchImpl: typeof fetch = fetch): Promise<void> {
  const res = await fetchImpl(`${db.url}/rest/v1/user_settings?on_conflict=user_id,key`, {
    method: 'POST',
    headers: { ...db.headers, Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({ user_id: USER_ID, key, value, updated_at: new Date().toISOString() }),
  });
  if (!res.ok) throw new Error(`Supabase error writing ${key}: HTTP ${res.status}`);
}
