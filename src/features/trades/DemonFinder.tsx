import { DEMONS, DEMON_STOP_THRESHOLD, type DemonKey, type DemonState } from '@/types/journal';
import { Section, TextButton } from '@/ui/primitives';
import { cx } from '@/ui/classes';

interface Props {
  demons: DemonState;
  onSetCount: (key: DemonKey, count: number) => void;
  /** Resets immediately; the page offers Undo. */
  onReset: () => void;
}

export function DemonFinder({ demons, onSetCount, onReset }: Props) {
  // The worst offenders get full-strength text so they stand out.
  const counts = DEMONS.map((d) => demons.counts[d.key] ?? 0);
  const maxCount = Math.max(0, ...counts);
  const anyCount = maxCount > 0;

  return (
    <Section
      title="Demon finder"
      description={
        <>
          Tap a cell to log a demon. {DEMON_STOP_THRESHOLD} in a row means stop trading.
          {demons.resetAt && <> Last reset: {demons.resetAt}.</>}
        </>
      }
      actions={<TextButton onClick={onReset} disabled={!anyCount}>Reset all</TextButton>}
    >
      <div className="relative overflow-x-auto pin-first">
        <table className="w-full min-w-[560px]">
          <thead>
            <tr>
              <th className="py-2 pr-3 text-left font-normal text-fg-3 border-b border-rule-2 w-56">Demon</th>
              {Array.from({ length: DEMON_STOP_THRESHOLD }, (_, i) => (
                <th key={i} className="py-2 px-0.5 text-center font-normal text-fg-3 border-b border-rule-2 w-9">{i + 1}</th>
              ))}
              <th className="py-2 pl-3 text-right font-normal text-fg-3 border-b border-rule-2">Status</th>
            </tr>
          </thead>
          <tbody>
            {DEMONS.map((d) => {
              const count = demons.counts[d.key] ?? 0;
              const stop = count >= DEMON_STOP_THRESHOLD;
              const isHot = count > 0 && count === maxCount;
              return (
                <tr key={d.key}>
                  <td className={cx('py-1.5 pr-3 border-b border-rule', stop ? 'text-down font-bold' : isHot ? 'text-fg font-bold' : 'text-fg-2')}>
                    {d.label}
                  </td>
                  {Array.from({ length: DEMON_STOP_THRESHOLD }, (_, i) => {
                    const cellNum = i + 1;
                    const filled = cellNum <= count;
                    return (
                      <td key={i} className="py-1.5 px-0.5 border-b border-rule">
                        <button
                          type="button"
                          aria-label={`${d.label}: set to ${cellNum}`}
                          aria-pressed={filled}
                          // Clicking the current count steps it back by one.
                          onClick={() => onSetCount(d.key, count === cellNum ? cellNum - 1 : cellNum)}
                          className={cx(
                            'size-[22px] mx-auto block border text-[11px]',
                            filled
                              ? stop ? 'bg-down border-down text-black' : 'bg-fg border-fg text-black'
                              : 'border-rule-2 text-fg-3 hover:border-fg-3 hover:text-fg',
                          )}
                        >{filled ? '✓' : cellNum}</button>
                      </td>
                    );
                  })}
                  <td className="py-1.5 pl-3 text-right border-b border-rule whitespace-nowrap">
                    {stop ? <span className="text-down font-bold">Stop trading</span>
                      : count > 0 ? <span className="text-fg-2">{count}/{DEMON_STOP_THRESHOLD}</span>
                        : <span className="text-fg-3">—</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Section>
  );
}
