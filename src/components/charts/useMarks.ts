import { useRef, useState, type KeyboardEvent } from 'react';

const NEXT = new Set(['ArrowRight', 'ArrowDown']);
const PREV = new Set(['ArrowLeft', 'ArrowUp']);

/**
 * Hover, tap and keyboard behaviour shared by the marks of a chart.
 *
 *  - One roving tab stop: the chart is one Tab stop; arrow keys (and Home / End) move focus between its marks.
 *  - The active mark (hovered, tapped or focused) drives the tooltip; Escape hides it.
 *  - Click and Enter / Space call onSelect; with onSelect the marks are buttons, without it images.
 */
export function useMarks(n: number, onSelect?: (index: number) => void) {
  const [hover, setHover] = useState<number | null>(null);
  const [focused, setFocused] = useState<number | null>(null);
  const [stop, setStop] = useState(0);
  const els = useRef<(SVGGElement | null)[]>([]);

  const tabStop = Math.min(stop, Math.max(0, n - 1));
  const raw = hover ?? focused;
  const active = raw !== null && raw < n ? raw : null;

  const moveTo = (i: number) => {
    const to = Math.max(0, Math.min(n - 1, i));
    setStop(to);
    els.current[to]?.focus();
  };

  const markProps = (i: number, label: string) => ({
    ref: (el: SVGGElement | null) => {
      els.current[i] = el;
    },
    'data-mark': '',
    tabIndex: i === tabStop ? 0 : -1,
    role: onSelect ? 'button' : 'img',
    'aria-label': label,
    onMouseEnter: () => setHover(i),
    onMouseLeave: () => setHover((h) => (h === i ? null : h)),
    onFocus: () => {
      setFocused(i);
      setStop(i);
    },
    onBlur: () => setFocused((f) => (f === i ? null : f)),
    onClick: () => {
      setHover(i);
      onSelect?.(i);
    },
    onKeyDown: (e: KeyboardEvent) => {
      if (NEXT.has(e.key)) moveTo(i + 1);
      else if (PREV.has(e.key)) moveTo(i - 1);
      else if (e.key === 'Home') moveTo(0);
      else if (e.key === 'End') moveTo(n - 1);
      else if (e.key === 'Escape') {
        setHover(null);
        setFocused(null);
        return;
      } else if ((e.key === 'Enter' || e.key === ' ') && onSelect) onSelect(i);
      else return;
      e.preventDefault();
    },
  });

  return { active, markProps };
}
