import { useEffect, useState } from 'react';
import { Row } from '@/features/settings/Row';
import { Check } from '@/ui/primitives';
import { getPublicStatus, type PublicStatus } from '@/lib/api/publicPage';
import { setCloudSetting } from '@/lib/api/cloudSettings';

const PUBLIC_SETTING_KEY = 'journal-public';

/**
 * Public page (/p): read-only, % and R only. The server switch is the
 * PUBLIC_PAGE env var; this toggle can hide the page without a redeploy.
 * Synced setup only. Applies right away, like the rows below it.
 */
export function PublicPageRow() {
  const [status, setStatus] = useState<PublicStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    getPublicStatus().then(setStatus).catch((e: Error) => setError(e.message));
  }, []);

  async function toggle(on: boolean) {
    if (!status) return;
    setSaving(true);
    setError(null);
    try {
      await setCloudSetting(PUBLIC_SETTING_KEY, { enabled: on });
      setStatus({ ...status, enabled: on, live: status.envEnabled && on });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save');
    } finally {
      setSaving(false);
    }
  }

  const url = `${window.location.origin}/p`;
  return (
    <Row
      id="setup-public"
      title="Public page"
      description="A read-only page anyone with the link can open: returns, drawdown, win rate, R per trade and setup tags. Never dollar amounts, notes or your wallet."
    >
      {error && <p role="alert" className="text-down mb-2">{error}</p>}
      {!status ? (
        !error && <p className="text-fg-3">Checking…</p>
      ) : (
        <div className="space-y-3 max-w-[640px]">
          <p className="text-fg-2">
            Server switch <span className="text-fg">PUBLIC_PAGE</span>:{' '}
            {status.envEnabled
              ? <span className="text-up">on</span>
              : <span className="text-fg-3">off. Set PUBLIC_PAGE=true in your Vercel environment variables and redeploy.</span>}
          </p>
          <Check checked={status.enabled} onChange={(v) => { if (!saving) void toggle(v); }}>
            Show the public page
          </Check>
          <p className="text-fg-2">
            {status.live
              ? <>Live at <a href="/p" target="_blank" rel="noreferrer" className="text-accent hover:text-accent-hover underline underline-offset-4">{url}</a>. Updates within 5 minutes of a sync.</>
              : <span className="text-fg-3">Not public. {url} shows "not public right now".</span>}
          </p>
        </div>
      )}
    </Row>
  );
}
