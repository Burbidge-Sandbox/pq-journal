/**
 * Turn Hyperliquid fills into journal trades.
 *
 * A trade is one round trip on one coin: it opens when the position leaves 0
 * and closes when it returns to 0. A fill that flips the position (long to
 * short in one fill) closes one trade and opens the next; its size, fee and
 * closedPnl are split at the zero crossing. Positions are tracked with each
 * fill's startPosition, so a fill missing from the window can't drift the count.
 *
 * Pure functions only: api/hl-sync.ts does the fetching and the database.
 */

import type { HlFill, HlFunding, HlHistoricalOrder } from './hyperliquid.js';

// ─── Grouping ────────────────────────────────────────────────────────────────

export interface GroupedTrade {
  hlKey: string;            // coin + '-' + tid of the first fill
  coin: string;
  direction: 'long' | 'short';
  openTime: number;         // ms, first fill
  lastTime: number;         // ms, last fill (the close, once closed)
  open: boolean;            // position still running
  entryPrice: number;       // size-weighted over opening fills
  exitPrice: number | null; // size-weighted over closing fills, null until something closes
  closedPnl: number;        // Σ closedPnl
  fees: number;             // Σ fee (opening and closing fills)
  openedQty: number;
  closedQty: number;
  maxSize: number;          // largest absolute position during the trade
}

export interface GroupResult {
  trades: GroupedTrade[];
  /** Fills that reduce a position opened before the window (or before HL_START_DATE). */
  ignoredFills: number;
}

interface Building {
  t: GroupedTrade;
  entryNotional: number;
  exitNotional: number;
}

/** Spot fills ("@107", "PURR/USDC") have no position to round-trip. */
export function isPerpFill(f: Pick<HlFill, 'coin'>): boolean {
  return !f.coin.startsWith('@') && !f.coin.includes('/');
}

function nearZero(x: number, scale: number): boolean {
  return Math.abs(x) <= 1e-9 * Math.max(1, Math.abs(scale));
}

function finish(b: Building): GroupedTrade {
  const t = b.t;
  t.entryPrice = t.openedQty > 0 ? b.entryNotional / t.openedQty : 0;
  t.exitPrice = t.closedQty > 0 ? b.exitNotional / t.closedQty : null;
  return t;
}

export function groupFills(fills: readonly HlFill[]): GroupResult {
  const sorted = fills.filter(isPerpFill).slice().sort((a, b) => a.time - b.time || a.tid - b.tid);
  const current = new Map<string, Building>();
  const done: GroupedTrade[] = [];
  let ignoredFills = 0;

  for (const f of sorted) {
    const sz = Number(f.sz);
    const px = Number(f.px);
    const fee = Number(f.fee);
    const pnl = Number(f.closedPnl);
    const start = Number(f.startPosition);
    if (!(sz > 0) || !Number.isFinite(px) || !Number.isFinite(start)) continue;

    const signed = f.side === 'B' ? sz : -sz;
    const end = start + signed;
    const reducing = !nearZero(start, start) && Math.sign(signed) !== Math.sign(start);
    const closeQty = reducing ? Math.min(sz, Math.abs(start)) : 0;
    const openQty = nearZero(sz - closeQty, sz) ? 0 : sz - closeQty;
    const closeFee = fee * (closeQty / sz);

    let b = current.get(f.coin);
    if (closeQty > 0) {
      if (!b) {
        // Closing a position this window never saw open.
        ignoredFills += 1;
      } else {
        b.exitNotional += px * closeQty;
        b.t.closedQty += closeQty;
        b.t.closedPnl += pnl;
        b.t.fees += closeFee;
        b.t.lastTime = f.time;
        if (openQty > 0 || nearZero(end, start)) {
          b.t.open = false;
          done.push(finish(b));
          current.delete(f.coin);
          b = undefined;
        }
      }
    }

    if (openQty > 0) {
      // A fill that adds to a position whose open we never saw is ignored too.
      if (!b && closeQty === 0 && !nearZero(start, start)) { ignoredFills += 1; continue; }
      if (!b) {
        b = {
          t: {
            hlKey: `${f.coin}-${f.tid}`,
            coin: f.coin,
            direction: signed > 0 ? 'long' : 'short',
            openTime: f.time,
            lastTime: f.time,
            open: true,
            entryPrice: 0,
            exitPrice: null,
            closedPnl: 0,
            fees: 0,
            openedQty: 0,
            closedQty: 0,
            maxSize: 0,
          },
          entryNotional: 0,
          exitNotional: 0,
        };
        current.set(f.coin, b);
      }
      b.entryNotional += px * openQty;
      b.t.openedQty += openQty;
      b.t.fees += fee - closeFee;
      b.t.lastTime = f.time;
    }

    if (b) b.t.maxSize = Math.max(b.t.maxSize, Math.abs(end));
  }

  for (const b of current.values()) done.push(finish(b));
  done.sort((a, b) => a.openTime - b.openTime);
  return { trades: done, ignoredFills };
}

// ─── Stop, funding, dates ────────────────────────────────────────────────────

/** A stop placed this soon after the first fill still counts as there at entry. */
export const STOP_GRACE_MS = 60_000;

const DEAD_STATUSES = new Set(['canceled', 'marginCanceled', 'reduceOnlyCanceled', 'rejected']);

/**
 * Trigger price of the reduce-only stop that protected the trade at entry, or
 * null. Picks the stop placed closest to the first fill.
 */
export function findEntryStop(t: GroupedTrade, orders: readonly HlHistoricalOrder[]): number | null {
  const exitSide = t.direction === 'long' ? 'A' : 'B';
  let best: { px: number; gap: number } | null = null;
  for (const { order: o, status, statusTimestamp } of orders) {
    if (o.coin !== t.coin || !o.isTrigger || o.side !== exitSide) continue;
    if (!/stop/i.test(o.orderType) || !(o.reduceOnly || o.isPositionTpsl)) continue;
    if (o.timestamp > t.openTime + STOP_GRACE_MS) continue;
    if (DEAD_STATUSES.has(status) && statusTimestamp < t.openTime) continue; // gone before entry
    const px = Number(o.triggerPx);
    if (!(px > 0)) continue;
    // A stop on the wrong side of the entry is a take-profit in disguise.
    if (t.direction === 'long' ? px >= t.entryPrice : px <= t.entryPrice) continue;
    const gap = Math.abs(o.timestamp - t.openTime);
    if (!best || gap < best.gap) best = { px, gap };
  }
  return best ? Math.round(best.px * 1e8) / 1e8 : null;
}

/** Net funding (USDC, + received / − paid) on the coin while the trade was open. */
export function fundingFor(t: GroupedTrade, funding: readonly HlFunding[], now: number): number {
  const end = t.open ? now : t.lastTime;
  let sum = 0;
  for (const f of funding) {
    if (f.delta.coin === t.coin && f.time >= t.openTime && f.time <= end) sum += Number(f.delta.usdc) || 0;
  }
  return sum;
}

export const TRADE_TIME_ZONE = 'America/Denver';

/** YYYY-MM-DD of a ms timestamp in America/Denver. */
export function denverDate(ms: number): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: TRADE_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(new Date(ms));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** ms of 00:00 America/Denver on a YYYY-MM-DD date. */
export function denverMidnight(date: string): number {
  const [y, m, d] = date.split('-').map(Number);
  const utcGuess = Date.UTC(y, m - 1, d);
  // Offset of Denver from UTC at that moment (−7h MST or −6h MDT).
  const asDenver = new Date(new Date(utcGuess).toLocaleString('en-US', { timeZone: TRADE_TIME_ZONE }));
  const asUtc = new Date(new Date(utcGuess).toLocaleString('en-US', { timeZone: 'UTC' }));
  return utcGuess + (asUtc.getTime() - asDenver.getTime());
}

// ─── Journal rows ────────────────────────────────────────────────────────────

export const HL_ACCOUNT_ID = 'hyperliquid';
export const FUNDING_NOTE_PREFIX = '[HL funding]';
/** Held under this long → scalp, else swing. Editable per trade; a re-sync keeps your choice. */
export const SCALP_MAX_MS = 24 * 60 * 60 * 1000;

/** The importer's own fields on a trades row (plus source, hl_key, hl_auto). */
export interface ImportedRow {
  trade_date: string;
  account: string;
  asset: string;
  trade_type: 'scalp' | 'swing';
  direction: 'long' | 'short';
  result: 'win' | 'loss' | 'be';
  risk_usd: number;
  pnl_usd: number;
  fees_usd: number;
  entry_price: number;
  exit_price: number | null;
  stop_price: number | null;
  position_open: boolean;
  close_pct: number | null;
  notes: string;
  source: 'hyperliquid';
  hl_key: string;
  hl_auto: HlAuto;
}

/** Last values the importer wrote for fields you may edit by hand. */
export interface HlAuto {
  risk_usd: number;
  stop_price: number | null;
  trade_type: 'scalp' | 'swing';
}

const round = (x: number, dp = 6) => Math.round(x * 10 ** dp) / 10 ** dp;

/** be when |pnl| is under 0.1R, else win or loss. With no risk, any non-zero P&L decides. */
export function resultFor(pnl: number, risk: number): 'win' | 'loss' | 'be' {
  const threshold = risk > 0 ? 0.1 * risk : 0;
  if (Math.abs(pnl) < threshold || pnl === 0) return 'be';
  return pnl > 0 ? 'win' : 'loss';
}

export function fundingNote(usdc: number): string {
  const sign = usdc > 0 ? '+' : usdc < 0 ? '-' : '';
  return `${FUNDING_NOTE_PREFIX} ${sign}$${Math.abs(usdc).toFixed(2)} (not in P&L)`;
}

export function toImportedRow(
  t: GroupedTrade,
  opts: { defaultRisk: number; stop: number | null; funding: number },
): ImportedRow {
  const pnl = round(t.closedPnl - t.fees);
  const risk = opts.stop != null ? round(Math.abs(t.entryPrice - opts.stop) * t.maxSize, 2) : opts.defaultRisk;
  const tradeType = t.lastTime - t.openTime < SCALP_MAX_MS ? 'scalp' : 'swing';
  return {
    trade_date: denverDate(t.lastTime),
    account: HL_ACCOUNT_ID,
    asset: t.coin.slice(0, 32),
    trade_type: tradeType,
    direction: t.direction,
    result: resultFor(pnl, risk),
    risk_usd: risk,
    pnl_usd: pnl,
    fees_usd: round(Math.max(t.fees, 0)),
    entry_price: round(t.entryPrice, 8),
    exit_price: t.exitPrice != null ? round(t.exitPrice, 8) : null,
    stop_price: opts.stop,
    position_open: t.open,
    close_pct: t.open && t.closedQty > 0 && t.maxSize > 0 ? round(Math.min(100, (t.closedQty / t.maxSize) * 100), 2) : null,
    notes: fundingNote(opts.funding),
    source: 'hyperliquid',
    hl_key: t.hlKey,
    hl_auto: { risk_usd: risk, stop_price: opts.stop, trade_type: tradeType },
  };
}

// ─── Re-sync merge ───────────────────────────────────────────────────────────

/** A stored trades row, as far as the merge cares. */
export interface StoredRow {
  id: string;
  trade_date: string;
  asset: string;
  trade_type: string;
  direction: string;
  result: string;
  risk_usd: number | string;
  pnl_usd: number | string;
  fees_usd: number | string | null;
  entry_price: number | string | null;
  exit_price: number | string | null;
  stop_price: number | string | null;
  position_open: boolean | null;
  close_pct: number | string | null;
  notes: string | null;
  hl_auto: Partial<HlAuto> | null;
}

// Always follow the exchange. Everything else (setup, emotion, demons,
// followed_rules, chart_url, account) is never written after the insert.
const OWNED = ['trade_date', 'asset', 'direction', 'pnl_usd', 'fees_usd', 'entry_price', 'exit_price', 'position_open', 'close_pct'] as const;
// Follow the exchange only until you change them by hand.
const SOFT = ['risk_usd', 'stop_price', 'trade_type'] as const;

function same(a: unknown, b: unknown): boolean {
  if (a == null || b == null) return a == null && b == null;
  if (typeof a === 'number' || typeof b === 'number') {
    const x = Number(a), y = Number(b);
    return Number.isFinite(x) && Number.isFinite(y) && Math.abs(x - y) <= 1e-6 * Math.max(1, Math.abs(x));
  }
  return a === b;
}

/** Replace the funding line, keep the rest. If you deleted the line, it stays deleted. */
export function mergeNotes(existing: string | null, line: string): string | null {
  if (existing == null || existing === '') return line;
  const lines = existing.split('\n');
  const i = lines.findIndex((l) => l.startsWith(FUNDING_NOTE_PREFIX));
  if (i < 0) return existing;
  lines[i] = line;
  return lines.join('\n');
}

/**
 * The PATCH that brings a stored imported trade up to date, or null when
 * nothing changed. Hand edits survive: see OWNED / SOFT above and mergeNotes.
 */
export function mergeImported(stored: StoredRow, next: ImportedRow): Record<string, unknown> | null {
  const patch: Record<string, unknown> = {};
  for (const col of OWNED) {
    if (!same(stored[col], next[col])) patch[col] = next[col];
  }

  const auto = stored.hl_auto ?? {};
  const nextAuto: HlAuto = { risk_usd: next.risk_usd, stop_price: next.stop_price, trade_type: next.trade_type };
  let autoChanged = false;
  for (const col of SOFT) {
    const edited = !(col in auto) || !same(stored[col], auto[col]);
    if (edited) {
      // Keep your value and the old snapshot, so it still reads as edited next time.
      (nextAuto as unknown as Record<string, unknown>)[col] = auto[col];
      continue;
    }
    if (!same(stored[col], next[col])) patch[col] = next[col];
    if (!same(auto[col], next[col])) autoChanged = true;
  }
  if (autoChanged) patch.hl_auto = nextAuto;

  const risk = Number('risk_usd' in patch ? patch.risk_usd : stored.risk_usd) || 0;
  const pnl = Number(next.pnl_usd);
  const result = resultFor(pnl, risk);
  if (stored.result !== result) patch.result = result;

  const notes = mergeNotes(stored.notes, next.notes);
  if (notes !== stored.notes) patch.notes = notes;

  return Object.keys(patch).length ? patch : null;
}
