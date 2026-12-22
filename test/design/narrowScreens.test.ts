import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const bundle = readFileSync(resolve(process.cwd(), 'design/bundle.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

// The other narrow-screen rules are measured in a real browser: e2e/amountWidths.spec.ts.
describe('narrow screens', () => {
  it('keeps the badge dot round when its words wrap', () => {
    expect(bundle).toMatch(/\.ds-badge::before \{[^}]*flex: none;/);
  });
});
