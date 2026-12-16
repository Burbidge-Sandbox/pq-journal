/** Clients for /api/public: the public payload (no auth) and its on/off status (Setup, signed in). */
import type { PublicPayload } from '../../../api/_lib/publicStats';

export type { PublicPayload };

export async function getPublicPayload(): Promise<PublicPayload | null> {
  const res = await fetch('/api/public');
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Public page unavailable (${res.status})`);
  return (await res.json()) as PublicPayload;
}

export interface PublicStatus { envEnabled: boolean; enabled: boolean; live: boolean }

export async function getPublicStatus(): Promise<PublicStatus> {
  const res = await fetch('/api/public?status=1', { credentials: 'same-origin', cache: 'no-store' });
  if (!res.ok) throw new Error(`Public page status failed: ${res.status}`);
  return (await res.json()) as PublicStatus;
}
