import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const bundle = readFileSync(resolve(process.cwd(), 'design/bundle.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

describe('narrow screens', () => {
  it('keeps the badge dot round when its words wrap', () => {
    expect(bundle).toMatch(/\.ds-badge::before \{[^}]*flex: none;/);
  });

  it('gives who changed a fee, and when, a full line', () => {
    expect(bundle).toMatch(/\.ds-fees__who \{[^}]*grid-column: 1 \/ -1;/);
  });

  it('stacks paired fields that need the width, below 480px', () => {
    expect(bundle).toMatch(/@media \(max-width: 479\.98px\) \{ \.ds-fields-2--stack \{ grid-template-columns: minmax\(0, 1fr\); \} \}/);
  });
});
