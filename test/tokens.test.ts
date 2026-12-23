import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { tokensToCss } from '../scripts/tokens-to-css.mjs';

const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');
const tokensJson = JSON.parse(read('../design/tokens.json')) as unknown;

describe('tokensToCss', () => {
  const css = tokensToCss(tokensJson);

  it('emits colour, spacing, radius and font tokens as custom properties', () => {
    expect(css).toContain('--accent: #0b5cad;');
    expect(css).toContain('--space-3-5: 14px;');
    expect(css).toContain('--radius-pill: 999px;');
    expect(css).toContain('--font-sans: "Inter Variable", Inter, "Noto Sans Devanagari Variable", system-ui');
  });

  it('turns colour aliases into var() references', () => {
    expect(css).toContain('--intra-ink: var(--ink-2);');
  });

  it('puts everything in a single :root block', () => {
    expect(css.match(/:root\s*\{/g)).toHaveLength(1);
  });

  it('matches the committed src/styles/tokens.css (no drift)', () => {
    expect(read('../src/styles/tokens.css')).toBe(css);
  });
});
