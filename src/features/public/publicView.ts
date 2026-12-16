import type { PublicPayload } from '@/lib/api/publicPage';
import type { IndexPoint } from '@/features/performance/metrics';

// Turn the public payload (% and R only) into the shapes the existing
// performance components take. Nothing here ever sees a dollar amount.

export const DEFAULT_PUBLIC_NAME = 'Trading journal';

export function publicDisplayName(raw: string | undefined): string {
  const name = raw?.trim();
  return name ? name.slice(0, 60) : DEFAULT_PUBLIC_NAME;
}

/** True on the public routes, /p and /public (trailing slash allowed). */
export function isPublicPath(pathname: string): boolean {
  return /^\/(p|public)\/?$/.test(pathname);
}

/** Growth of 1 unit, as GrowthChart draws it: cumulative return + 1. */
export function growthFromCurve(curve: PublicPayload['curve']): IndexPoint[] {
  return curve.map((p) => ({ date: p.date, value: 1 + p.value }));
}

export function calendarFromMonthly(monthly: PublicPayload['monthly']) {
  const months = new Map(monthly.map((m) => [m.month, m.value]));
  const years = new Map<string, number>();
  let best: { key: string; ret: number } | null = null;
  let worst: { key: string; ret: number } | null = null;
  for (const [key, ret] of months) {
    const y = key.slice(0, 4);
    years.set(y, (1 + (years.get(y) ?? 0)) * (1 + ret) - 1);
    if (!best || ret > best.ret) best = { key, ret };
    if (!worst || ret < worst.ret) worst = { key, ret };
  }
  return { monthly: months, yearly: years, best, worst };
}
