import type { Page } from '@playwright/test';

/**
 * Money figures that are split over two lines, or that reach outside the content box of anything around them
 * (their column, their row, their card). Runs in the page.
 */
export const amountFaults = (page: Page) =>
  page.evaluate(() => {
    const AMOUNT = /[+−-]?₹\u00a0?\d[\d,]*(?:\.\d+)?(?:K|L|Cr|\u00a0(?:हज़ार|लाख|करोड़))?/g;
    const out: string[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const parent = node.parentElement!;
      if (!parent.checkVisibility({ visibilityProperty: true }) || parent.closest('.app-sr-only, title, script, style')) continue;
      for (const match of node.textContent!.matchAll(AMOUNT)) {
        const range = document.createRange();
        range.setStart(node, match.index);
        range.setEnd(node, match.index + match[0].length);
        const rects = [...range.getClientRects()].filter((r) => r.width > 0);
        if (rects.length === 0) continue;
        const name = `"${match[0]}" in ${parent.tagName.toLowerCase()}.${parent.getAttribute('class') ?? ''}`;
        if (rects.some((r) => Math.abs(r.top - rects[0]!.top) > 2)) {
          out.push(`split over two lines: ${name}`);
          continue;
        }
        const left = Math.min(...rects.map((r) => r.left));
        const right = Math.max(...rects.map((r) => r.right));
        for (let el: Element | null = parent; el && el !== document.body; el = el.parentElement) {
          const style = getComputedStyle(el);
          if (style.display === 'inline' || style.display === 'contents' || (el instanceof SVGElement && el.tagName !== 'svg')) continue;
          const box = el.getBoundingClientRect();
          const inner = [box.left + parseFloat(style.paddingLeft), box.right - parseFloat(style.paddingRight)] as const;
          if (left < inner[0] - 1 || right > inner[1] + 1) {
            out.push(`outside its box: ${name}: ${Math.round(left)}..${Math.round(right)} in ${el.tagName.toLowerCase()}.${el.getAttribute('class') ?? ''} ${Math.round(inner[0])}..${Math.round(inner[1])}`);
            break;
          }
        }
      }
    }
    return out;
  });
