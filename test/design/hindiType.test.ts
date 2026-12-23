import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

/** Innermost rules only, so the ones inside @media are read too. */
const rules = [css('design/bundle.css'), css('src/styles/app.css')].flatMap((sheet) =>
  [...sheet.matchAll(/([^{};]+)\{([^{}]*)\}/g)].map(([, selector, body]) => ({
    selectors: selector!.split(',').map((s) => s.trim()),
    body: body!,
  })),
);

/** What the Hindi rules for this selector declare. */
const hindi = (selector: string) =>
  rules
    .filter((r) => r.selectors.includes(`${selector}:lang(hi)`))
    .map((r) => r.body)
    .join(';');

describe('Hindi type rules', () => {
  it('falls back to Noto Sans Devanagari straight after Inter', () => {
    const list = /--font-sans:([^;]+);/.exec(css('src/styles/tokens.css'))![1]!.split(',').map((f) => f.trim());
    expect(list.slice(0, 3)).toEqual(['"Inter Variable"', 'Inter', '"Noto Sans Devanagari Variable"']);
  });

  it('undoes capitals and letter-spacing wherever they are set', () => {
    const missing = rules.flatMap(({ selectors, body }) =>
      selectors
        .filter((s) => !s.includes(':lang(hi)'))
        .flatMap((s) => [
          ...(/text-transform:\s*uppercase/.test(body) && !/text-transform:\s*none/.test(hindi(s)) ? [`${s}: text-transform`] : []),
          ...(/letter-spacing:/.test(body) && !/letter-spacing:\s*normal/.test(hindi(s)) ? [`${s}: letter-spacing`] : []),
        ]),
    );
    expect(missing).toEqual([]);
  });

  it.each([
    ['.ds-overline', '13px', '20px'],
    ['.overline', '13px', '20px'],
    ['.ds-stat__label', '13px', '20px'],
    ['.ds-table th', '13px', '20px'],
    ['.ds-row__meta', '13px', '20px'],
    ['.ds-flag', '13px', '20px'],
    ['.ds-chart__tooltip-title', '13px', '20px'],
    ['.ds-chart__panel-title', '13px', '20px'],
    ['.app-legend', '13px', '20px'],
    ['.app-radio__sub', '13px', '20px'],
    ['.ds-chip', '12px', '18px'],
    ['.app-voidchip', '12px', '18px'],
  ])('gives %s room for vowel signs', (selector, size, line) => {
    expect(hindi(selector)).toContain(`font-size: ${size}`);
    expect(hindi(selector)).toContain(`line-height: ${line}`);
  });

  it('opens up the product title', () => {
    expect(hindi('.title-xl')).toContain('line-height: 1.3');
  });
});
