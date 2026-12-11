import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Design-system compliance guard.
 *
 *  - Every <button> and <a role="button"> in web/src/**\/*.tsx carries a class from the design system's
 *    control families (derived from design/bundle.css, below), so the browser's grey button chrome can never
 *    show again.
 *  - src/styles/app.css has no hex or rgb() colours: colours come from tokens (var(--...)).
 *
 * Escape hatch for a genuine exception: put a comment containing `ds-compliance-ok: <reason>` on the line
 * right above the element, or inside its opening tag. The reason is required.
 */

const WEB = join(__dirname, '..', '..');
const SRC = join(WEB, 'src');
const BUNDLE = readFileSync(join(WEB, 'design', 'bundle.css'), 'utf8');
const APP_CSS = readFileSync(join(SRC, 'styles', 'app.css'), 'utf8');

/**
 * The classes a clickable element may carry: the last compound selector of every bundle.css rule that
 * styles focus (`:focus-visible`) or qualifies an element (`button.x`, `a.x`). That yields ds-btn, ds-link,
 * ds-iconbtn, ds-seg__item, ds-row, ds-input (a picker button), ds-banner--link ...
 */
function controlFamilies(css: string): Set<string> {
  const out = new Set<string>();
  const withoutComments = css.replace(/\/\*[\s\S]*?\*\//g, '');
  for (const rule of withoutComments.matchAll(/([^{}]+)\{[^{}]*\}/g)) {
    for (const sel of (rule[1] ?? '').split(',').map((x) => x.trim())) {
      if (!sel.includes(':focus-visible') && !/(^|[\s>+~])(button|a)\./.test(sel)) continue;
      const last = sel.split(/[\s>+~]+/).pop() ?? '';
      for (const m of last.matchAll(/\.(ds-[a-z0-9_-]+)/g)) out.add(m[1] as string);
    }
  }
  return out;
}

function tsxFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? tsxFiles(p) : p.endsWith('.tsx') ? [p] : [];
  });
}

interface Control {
  where: string;
  tag: string;
  classes: string[];
  exempt: boolean;
}

/** Opening tags of <button> and <a ... role="button"> (also <Link role="button">), with the class names they can carry. */
function controlsInSource(s: string, name: string): Control[] {
  const found: Control[] = [];
  const open = /<(button|a|Link|NavLink)\b((?:[^>{]|\{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\})*)>/g;
  for (const m of s.matchAll(open)) {
    const tag = m[1] ?? '';
    const attrs = m[2] ?? '';
    if (tag !== 'button' && !/role=["']button["']/.test(attrs)) continue;
    const cls = /className=(?:"([^"]*)"|\{((?:[^{}]|\{[^{}]*\})*)\})/.exec(attrs);
    const raw = cls ? (cls[1] ?? cls[2] ?? '') : '';
    const classes = [...new Set([...raw.matchAll(/ds-[a-z0-9_-]+/g)].map((c) => c[0]))];
    const line = s.slice(0, m.index).split('\n').length;
    const before = s.slice(0, m.index).split('\n').slice(-2).join('\n'); // the line above the tag (and the tag's own line start)
    const exempt = /ds-compliance-ok:\s*\S/.test(before) || /ds-compliance-ok:\s*\S/.test(attrs);
    found.push({ where: `${name}:${line}`, tag, classes, exempt });
  }
  return found;
}

const controlsIn = (file: string): Control[] => controlsInSource(readFileSync(file, 'utf8'), relative(WEB, file));

describe('design-system compliance', () => {
  const families = controlFamilies(BUNDLE);

  it('derives the control families from bundle.css', () => {
    for (const f of ['ds-btn', 'ds-link', 'ds-iconbtn', 'ds-seg__item', 'ds-row']) expect(families.has(f), f).toBe(true);
  });

  it('every <button> and <a role="button"> uses a design-system control class', () => {
    const all = tsxFiles(SRC).flatMap(controlsIn);
    expect(all.length).toBeGreaterThan(50); // the scanner finds the app's controls, not nothing
    const offenders = all.filter((c) => !c.exempt && !c.classes.some((k) => families.has(k))).map((c) => `${c.where} <${c.tag}> classes: ${c.classes.join(' ') || '(none)'}`);
    expect(offenders, `Put these on a ds- class (see components/Button/README.md), or mark a genuine exception with "ds-compliance-ok: reason":\n${offenders.join('\n')}`).toEqual([]);
  });

  it('app.css has no hex or rgb colours (use tokens)', () => {
    const noComments = APP_CSS.replace(/\/\*[\s\S]*?\*\//g, '');
    const bad = [...noComments.matchAll(/#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(/g)].map((m) => m[0]);
    expect(bad).toEqual([]);
  });

  it('the scanner flags a bare button and honours the escape hatch (self-check)', () => {
    const bare = '<button type="button" className="app-thing" onClick={f}>x</button>';
    const link = '<a role="button" href="#" className={on ? "ds-btn ds-btn--text" : "ds-link"}>y</a>';
    const hatch = '{/* ds-compliance-ok: genuine exception */}\n<button type="button">z</button>';
    const c = controlsInSource(`${bare}\n${link}\n${hatch}`, 'probe.tsx');
    expect(c.map((x) => [x.classes.some((k) => families.has(k)), x.exempt])).toEqual([
      [false, false],
      [true, false],
      [false, true],
    ]);
  });
});
