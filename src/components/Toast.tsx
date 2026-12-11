import { useEffect, useRef, type ReactNode } from 'react';
import { Icon } from './Icon';

/**
 * A short confirmation above the footer: hides itself after `duration` ms, or when dismissed.
 * Give it a new `key` to show a new message (the timer starts again).
 */
export function Toast({
  children,
  onDismiss,
  dismissLabel,
  duration = 4000,
}: {
  children: ReactNode;
  onDismiss: () => void;
  dismissLabel: string;
  duration?: number;
}) {
  const latest = useRef(onDismiss);
  useEffect(() => {
    latest.current = onDismiss;
  });
  useEffect(() => {
    const id = setTimeout(() => latest.current(), duration);
    return () => clearTimeout(id);
  }, [duration]);

  return (
    <div className="app-toast" role="status" aria-live="polite">
      <Icon name="check" size={20} strokeWidth={2.4} className="ds-glyph--ok" />
      <span className="app-toast__text">{children}</span>
      <button type="button" className="ds-iconbtn app-toast__close" aria-label={dismissLabel} onClick={onDismiss}>
        <span aria-hidden="true">×</span>
      </button>
    </div>
  );
}
