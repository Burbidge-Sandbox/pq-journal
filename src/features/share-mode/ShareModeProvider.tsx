import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { ShareModeContext, useShareMode } from '@/features/share-mode/context';

// Share mode: hide every personal dollar amount site-wide so the page can be
// screenshotted and posted. Amounts render as a % / R / ratio where one exists,
// otherwise as MASK. All money on the site must go through <Money> or the
// formatters in utils/money.ts so this switch can't be bypassed.

const STORAGE_KEY = 'pq-share-mode-v1';

function isTypingTarget(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  return el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName);
}

export function ShareModeProvider({ children, initial }: { children: ReactNode; initial?: boolean }) {
  const [shareMode, setShareMode] = useState<boolean>(() => {
    if (initial != null) return initial;
    try { return localStorage.getItem(STORAGE_KEY) === '1'; } catch { return false; }
  });

  const toggleShareMode = useCallback(() => {
    setShareMode((on) => {
      try { localStorage.setItem(STORAGE_KEY, on ? '0' : '1'); } catch { /* storage blocked */ }
      return !on;
    });
  }, []);

  // Shift+P toggles, except while typing (a capital P in a field must not flip it).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Match the physical key: with Shift held, e.key can be "p" or "P" depending on platform/layout.
      if (e.code !== 'KeyP' || !e.shiftKey || e.metaKey || e.ctrlKey || e.altKey) return;
      if (isTypingTarget(e.target)) return;
      e.preventDefault();
      toggleShareMode();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [toggleShareMode]);

  return (
    <ShareModeContext.Provider value={{ shareMode, toggleShareMode }}>
      {children}
    </ShareModeContext.Provider>
  );
}

export function ShareModeToggle() {
  const { shareMode, toggleShareMode } = useShareMode();
  return (
    <button
      type="button"
      onClick={toggleShareMode}
      aria-pressed={shareMode}
      title={shareMode ? 'Share mode on: dollar amounts hidden (Shift+P)' : 'Hide dollar amounts for sharing (Shift+P)'}
      className={`inline-flex items-center gap-2 ${shareMode ? 'text-fg' : 'text-fg-2 hover:text-fg'}`}
    >
      <span aria-hidden className={`relative w-6 h-3 border ${shareMode ? 'border-accent' : 'border-rule-2'}`}>
        <span className={`absolute top-[2px] size-1.5 ${shareMode ? 'right-[2px] bg-accent' : 'left-[2px] bg-fg-3'}`} />
      </span>
      <span className="sm:hidden">Share</span>
      <span className="hidden sm:inline">Share mode</span>
    </button>
  );
}
