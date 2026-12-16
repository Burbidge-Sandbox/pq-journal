import type { HyperliquidSync } from '@/features/hyperliquid/useHyperliquidSync';
import { Button } from '@/ui/primitives';

/** "Sync Hyperliquid" with the last result (counts only) beside it. */
export function SyncHyperliquidButton({ hl }: { hl: HyperliquidSync }) {
  return (
    <span className="inline-flex items-center gap-3" data-capture-hide>
      {hl.error
        ? <span role="alert" className="text-down max-w-[320px] truncate" title={hl.error}>{hl.error}</span>
        : hl.status && <span className="text-fg-3">{hl.status}</span>}
      <Button onClick={() => void hl.sync()} disabled={hl.syncing}>
        {hl.syncing ? 'Syncing…' : 'Sync Hyperliquid'}
      </Button>
    </span>
  );
}
