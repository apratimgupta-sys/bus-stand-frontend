import { useCallback, useState } from 'react';

/** Width the charts lay out at until the element has been measured (and in tests: jsdom has no layout). */
export const FALLBACK_WIDTH = 640;

/**
 * The rendered width of an element, kept current with a ResizeObserver. Attach `ref` to the element. Charts draw
 * their SVG at this real pixel width (not scaled from a viewBox), so 12px ticks stay 12px.
 */
export function useSize(): { ref: (el: HTMLElement | null) => (() => void) | undefined; width: number } {
  const [width, setWidth] = useState(0);
  const ref = useCallback((el: HTMLElement | null) => {
    if (!el) return undefined;
    setWidth(Math.floor(el.getBoundingClientRect().width));
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width;
      if (w !== undefined) setWidth(Math.floor(w));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return { ref, width };
}
