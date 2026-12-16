-- Hyperliquid auto-import (api/hl-sync.ts).
-- Additive only: existing rows keep every value. Safe to run twice.

-- Where a trade came from: 'manual' (typed in the journal) or 'hyperliquid'
-- (imported). Nullable; rows from before this migration read back as 'manual'.
alter table trades add column if not exists source text default 'manual';

-- Import key: coin + tid of the trade's first fill, e.g. "BTC-118906512037719".
-- Unique so a re-sync updates the same row instead of adding a duplicate.
-- Manual trades leave it null (nulls never collide).
alter table trades add column if not exists hl_key text;
create unique index if not exists trades_hl_key on trades (hl_key);

-- The values the importer last wrote for fields you may change by hand
-- (risk_usd, stop_price, trade_type). A field whose current value differs from
-- this snapshot was edited, so a re-sync leaves it alone.
alter table trades add column if not exists hl_auto jsonb;

-- Sync cursor. Lives in user_settings like every other setting:
--   key 'hl-sync-state', value { lastFillTime, resumeFrom, lastSyncAt }
-- Written by the server only; the /api/settings route does not accept this key.
insert into user_settings (user_id, key, value)
values ('default', 'hl-sync-state', '{"lastFillTime": null, "resumeFrom": null, "lastSyncAt": null}'::jsonb)
on conflict (user_id, key) do nothing;

notify pgrst, 'reload schema';
