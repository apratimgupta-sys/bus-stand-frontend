import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ChartCard } from '@/components/charts/ChartCard';
import { HBarChart, HBarTable } from '@/components/charts/HBarChart';
import { HourChart, HourTable } from '@/components/charts/HourChart';
import { setLanguage } from '@/i18n/language';
import { SmallMultiples, SmallMultiplesTable, TimeChart, TimeTable } from '@/components/charts/TimeChart';

// jsdom has no layout or ResizeObserver: the tests set the measured width.
const size = vi.hoisted(() => ({ width: 640 }));
vi.mock('@/components/charts/useSize', () => ({ useSize: () => ({ ref: () => {}, width: size.width }) }));

beforeEach(() => {
  size.width = 640;
});

const WEEK = [
  { label: '5 Dec', value: 4620000 },
  { label: '6 Dec', value: 4485000 },
  { label: '7 Dec', value: 4930000 },
  { label: '8 Dec', value: 5190000 },
  { label: '9 Dec', value: 4760000 },
  { label: '10 Dec', value: 5215000 },
  { label: '11 Dec', value: 5105000 },
];
const PASSES = [640, 610, 690, 745, 670, 760, 794];

const TYPES = [
  { label: 'Bus (interstate)', value: 12450000, sub: '830 passes', cat: 1 as const },
  { label: 'Bus (intrastate)', value: 8250000, sub: '1,100 passes', cat: 2 as const },
  { label: 'Car', value: 6120000, sub: '1,224 passes', cat: 3 as const },
];

const marks = (c: HTMLElement) => [...c.querySelectorAll<SVGGElement>('[data-mark]')];

describe('TimeChart', () => {
  it('draws one bar per bucket', () => {
    const { container } = render(<TimeChart data={WEEK} valueLabel="Collection" format="rupees" variant="bars" />);
    expect(container.querySelectorAll('.ds-chart__bar')).toHaveLength(7);
    expect(container.querySelectorAll('.ds-chart__point')).toHaveLength(0);
  });

  it('draws a line with one point per bucket', () => {
    const data = PASSES.map((value, i) => ({ label: WEEK[i]!.label, value }));
    const { container } = render(<TimeChart data={data} valueLabel="Passes" format="count" variant="line" />);
    expect(container.querySelectorAll('.ds-chart__line')).toHaveLength(1);
    expect(container.querySelectorAll('.ds-chart__point')).toHaveLength(7);
  });

  it('a dense line (31 days on a phone) drops the dots but keeps a focusable column per day', () => {
    size.width = 360;
    const month = Array.from({ length: 31 }, (_, i) => ({ label: `${i + 1} Dec`, value: 500 + i }));
    const { container } = render(<TimeChart data={month} valueLabel="Passes" format="count" variant="line" />);
    expect(container.querySelectorAll('.ds-chart__point')).toHaveLength(0);
    expect(container.querySelectorAll('.ds-chart__line')).toHaveLength(1);
    expect(marks(container)).toHaveLength(31);
  });

  it('summarises the data on the svg and names every mark with its full figure', () => {
    const { container } = render(<TimeChart data={WEEK} valueLabel="Collection" format="rupees" variant="bars" />);
    const svg = container.querySelector('svg')!;
    expect(svg.getAttribute('aria-label')).toMatch(/Collection, 5 Dec to 11 Dec/);
    expect(svg.getAttribute('aria-label')).toMatch(/Highest 10 Dec, ₹52,150/);
    expect(screen.getByRole('img', { name: '10 Dec: ₹52,150 Collection' })).toBeInTheDocument();
  });

  it('axis ticks use compact Indian units with a plain 0', () => {
    const { container } = render(<TimeChart data={WEEK} valueLabel="Collection" format="rupees" variant="bars" />);
    const ticks = [...container.querySelectorAll('.ds-chart__tick')].map((t) => t.textContent);
    expect(ticks).toContain('0');
    expect(ticks).toContain('₹20K');
  });

  it('the plot starts at 48px in English and further right for the longer Hindi amounts', async () => {
    size.width = 328;
    const left = () => {
      const { container, unmount } = render(<TimeChart data={WEEK.map((d) => ({ ...d, value: d.value * 0.8 }))} valueLabel="Collection" format="rupees" variant="bars" />);
      const x = Number(container.querySelector('.ds-chart__axis')!.getAttribute('x1'));
      const ticks = [...container.querySelectorAll('.ds-chart__tick')].map((t) => t.textContent);
      unmount();
      return { x, ticks };
    };
    expect(left().x).toBe(48);
    await setLanguage('hi');
    expect(left().ticks).toContain('₹20\u00a0हज़ार');
    expect(left().x).toBeGreaterThan(60);
  });

  it('shows the tooltip on hover and hides it on leave', () => {
    const { container } = render(<TimeChart data={WEEK} valueLabel="Collection" format="rupees" variant="bars" />);
    expect(screen.queryByRole('tooltip')).toBeNull();
    fireEvent.mouseEnter(marks(container)[5]!);
    const tip = screen.getByRole('tooltip');
    expect(tip).toHaveTextContent('10 Dec');
    expect(tip).toHaveTextContent('₹52,150');
    expect(tip).toHaveTextContent('Collection');
    fireEvent.mouseLeave(marks(container)[5]!);
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('shows the tooltip on keyboard focus and arrow keys move it', () => {
    const { container } = render(<TimeChart data={WEEK} valueLabel="Collection" format="rupees" variant="bars" />);
    const m = marks(container);
    // Roving tab stop: one mark in the tab order.
    expect(m.map((x) => x.getAttribute('tabindex'))).toEqual(['0', '-1', '-1', '-1', '-1', '-1', '-1']);
    act(() => m[0]!.focus());
    expect(screen.getByRole('tooltip')).toHaveTextContent('5 Dec');
    fireEvent.keyDown(m[0]!, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(m[1]);
    expect(screen.getByRole('tooltip')).toHaveTextContent('6 Dec');
    expect(screen.getByRole('tooltip')).toHaveTextContent('₹44,850');
    fireEvent.keyDown(m[1]!, { key: 'End' });
    expect(document.activeElement).toBe(m[6]);
    fireEvent.keyDown(m[6]!, { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(m[5]);
    expect(m[5]!.getAttribute('tabindex')).toBe('0');
    fireEvent.keyDown(m[5]!, { key: 'Escape' });
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('onSelect fires on click and on Enter; selectable marks are buttons', () => {
    const onSelect = vi.fn();
    render(<TimeChart data={WEEK} valueLabel="Collection" format="rupees" variant="bars" onSelect={onSelect} />);
    const bar = screen.getByRole('button', { name: '7 Dec: ₹49,300 Collection' });
    fireEvent.click(bar);
    expect(onSelect).toHaveBeenLastCalledWith(2);
    fireEvent.keyDown(bar, { key: 'Enter' });
    expect(onSelect).toHaveBeenCalledTimes(2);
  });

  it('tap shows the tooltip too', () => {
    const { container } = render(<TimeChart data={WEEK} valueLabel="Collection" format="rupees" variant="bars" />);
    fireEvent.click(marks(container)[3]!);
    expect(screen.getByRole('tooltip')).toHaveTextContent('8 Dec');
  });

  it('empty data shows the empty text and no chart', () => {
    const { container } = render(<TimeChart data={[]} valueLabel="Collection" format="rupees" variant="bars" emptyText="No passes in this range" />);
    expect(screen.getByRole('status')).toHaveTextContent('No passes in this range');
    expect(container.querySelector('svg')).toBeNull();
  });

  it('a 1-pass bucket beside a 300-pass peak still draws a bar at least 2px tall', () => {
    const data = [
      { label: 'a', value: 300 },
      { label: 'b', value: 1 },
      { label: 'c', value: 0 },
    ];
    const { container } = render(<TimeChart data={data} valueLabel="Passes" format="count" variant="bars" />);
    const [, one, zero] = [...container.querySelectorAll('.ds-chart__bar')].map((b) => Number(b.getAttribute('data-base')) - Number(b.getAttribute('data-top')));
    expect(one).toBeGreaterThanOrEqual(2);
    expect(zero).toBe(0);
  });

  it('marks are ds-chart__mark groups whose hit area takes the focus ring', () => {
    const { container } = render(<TimeChart data={WEEK} valueLabel="Collection" format="rupees" variant="bars" />);
    for (const m of marks(container)) {
      expect(m).toHaveClass('ds-chart__mark');
      expect(m.querySelector(':scope > rect.ds-chart__hit')).not.toBeNull();
    }
  });

  it('all-zero data still draws a baseline and a 0 tick', () => {
    const zeros = WEEK.map((d) => ({ ...d, value: 0 }));
    const { container } = render(<TimeChart data={zeros} valueLabel="Collection" format="rupees" variant="bars" />);
    expect(container.querySelector('.ds-chart__axis')).not.toBeNull();
    expect([...container.querySelectorAll('.ds-chart__tick')].map((t) => t.textContent)).toContain('0');
    expect(container.innerHTML).not.toMatch(/NaN/);
  });

  it('below 480px the x labels thin out', () => {
    const month = Array.from({ length: 31 }, (_, i) => ({ label: `${i + 1} Dec`, value: 1000 * i }));
    const wide = render(<TimeChart data={month} valueLabel="Collection" format="rupees" variant="bars" />);
    const wideLabels = wide.container.querySelectorAll('[data-xlabel]').length;
    wide.unmount();
    size.width = 360;
    const narrow = render(<TimeChart data={month} valueLabel="Collection" format="rupees" variant="bars" />);
    const narrowLabels = narrow.container.querySelectorAll('[data-xlabel]').length;
    expect(narrowLabels).toBeGreaterThan(0);
    expect(narrowLabels).toBeLessThan(wideLabels);
    expect(narrow.container.querySelector('svg')!.getAttribute('width')).toBe('360');
  });

  it('TimeTable lists the same numbers in full', () => {
    render(<TimeTable data={WEEK} valueLabel="Collection" format="rupees" labelHeader="Date" />);
    const table = screen.getByRole('table');
    expect(within(table).getAllByRole('row')).toHaveLength(8);
    expect(within(table).getByRole('columnheader', { name: 'Collection' })).toBeInTheDocument();
    expect(within(table).getByText('₹52,150')).toBeInTheDocument();
  });
});

describe('SmallMultiples (Collection over time: ₹ bars, passes line below)', () => {
  const labels = WEEK.map((d) => d.label);
  const series = [
    { values: WEEK.map((d) => d.value), valueLabel: 'Collection', format: 'rupees' as const, variant: 'bars' as const },
    { values: PASSES, valueLabel: 'Passes', format: 'count' as const, variant: 'line' as const },
  ];

  it('draws both charts on the same x buckets, with one set of x labels', () => {
    const { container } = render(<SmallMultiples labels={labels} series={series} />);
    const bars = [...container.querySelectorAll('.ds-chart__bar')];
    const points = [...container.querySelectorAll('.ds-chart__point')];
    expect(bars).toHaveLength(7);
    expect(points).toHaveLength(7);
    // Each point sits over the centre of its bar.
    bars.forEach((b, i) => {
      expect(Number(points[i]!.getAttribute('cx'))).toBeCloseTo(Number(b.getAttribute('data-cx')), 5);
    });
    expect(container.querySelectorAll('[data-xlabel]')).toHaveLength(7);
    expect(container.querySelectorAll('svg')).toHaveLength(1);
    // Two value axes, each with its own unit: two panel titles.
    expect(screen.getByText('Collection')).toBeInTheDocument();
    expect(screen.getByText('Passes')).toBeInTheDocument();
  });

  it('one tooltip lists every series at that bucket; one tab stop per bucket', () => {
    const { container } = render(<SmallMultiples labels={labels} series={series} />);
    const m = marks(container);
    expect(m).toHaveLength(7);
    expect(m[5]!.getAttribute('aria-label')).toBe('10 Dec: ₹52,150 Collection, 760 Passes');
    fireEvent.mouseEnter(m[5]!);
    const tip = screen.getByRole('tooltip');
    expect(tip).toHaveTextContent('₹52,150');
    expect(tip).toHaveTextContent('760');
    expect(tip.querySelector('.ds-chart__swatch--line')).not.toBeNull();
  });

  it('no series renders the empty state, never throws', () => {
    const { container } = render(<SmallMultiples labels={labels} series={[]} emptyText="No passes in this range" />);
    expect(screen.getByRole('status')).toHaveTextContent('No passes in this range');
    expect(container.querySelector('svg')).toBeNull();
  });

  it('no buckets renders the empty state', () => {
    render(<SmallMultiples labels={[]} series={series.map((s) => ({ ...s, values: [] }))} emptyText="No passes in this range" />);
    expect(screen.getByRole('status')).toHaveTextContent('No passes in this range');
  });

  it('the table has a column per series', () => {
    render(<SmallMultiplesTable labels={labels} series={series} labelHeader="Date" />);
    const rows = screen.getAllByRole('row');
    expect(rows).toHaveLength(8);
    expect(within(rows[6]!).getAllByRole('cell').map((c) => c.textContent)).toEqual(['10 Dec', '₹52,150', '760']);
  });
});

describe('HBarChart', () => {
  it('draws one bar per category in its entity colour, with the value at the tip', () => {
    const { container } = render(<HBarChart data={TYPES} valueLabel="Collection" />);
    const bars = [...container.querySelectorAll('.ds-chart__bar')];
    expect(bars).toHaveLength(3);
    expect(bars.map((b) => b.getAttribute('class'))).toEqual([
      'ds-chart__bar ds-chart__cat-1',
      'ds-chart__bar ds-chart__cat-2',
      'ds-chart__bar ds-chart__cat-3',
    ]);
    expect([...container.querySelectorAll('.ds-chart__value')].map((v) => v.textContent)).toEqual(['₹1,24,500', '₹82,500', '₹61,200']);
  });

  it('keeps the names clear of the axis line when they sit above the bars (phones)', () => {
    size.width = 328;
    const { container } = render(<HBarChart data={TYPES} valueLabel="Collection" />);
    const axis = Number(container.querySelector('.ds-chart__axis')!.getAttribute('x1'));
    const names = [...container.querySelectorAll('.ds-chart__label')].map((n) => Number(n.getAttribute('x')));
    expect(names.every((x) => x - axis >= 8)).toBe(true);
  });

  it('a tiny non-zero value draws a bar at least 2px wide; 0 draws none', () => {
    const { container } = render(
      <HBarChart
        data={[
          { label: 'Bus', value: 10_00_00_000 },
          { label: 'Bike', value: 100 },
          { label: 'Tempo', value: 0 },
        ]}
        valueLabel="Collection"
      />,
    );
    const [, tiny, zero] = [...container.querySelectorAll('.ds-chart__bar')].map((b) => Number(b.getAttribute('data-end')) - Number(b.getAttribute('data-x')));
    expect(tiny).toBeGreaterThanOrEqual(2);
    expect(zero).toBe(0);
  });

  it('a seventh-and-later "other" category is muted, not a new hue', () => {
    const { container } = render(<HBarChart data={[{ label: 'Other', value: 100, cat: 'other' }]} valueLabel="Collection" />);
    expect(container.querySelector('.ds-chart__bar')!.getAttribute('class')).toBe('ds-chart__bar ds-chart__bar--muted');
  });

  it('tooltip on hover shows the value and the sub line; Enter selects', () => {
    const onSelect = vi.fn();
    render(<HBarChart data={TYPES} valueLabel="Collection" onSelect={onSelect} />);
    const car = screen.getByRole('button', { name: 'Car: ₹61,200 Collection, 1,224 passes' });
    fireEvent.mouseEnter(car);
    expect(screen.getByRole('tooltip')).toHaveTextContent('1,224 passes');
    act(() => car.focus());
    fireEvent.keyDown(car, { key: 'ArrowUp' });
    expect(document.activeElement).toHaveAttribute('aria-label', 'Bus (intrastate): ₹82,500 Collection, 1,100 passes');
    fireEvent.keyDown(document.activeElement!, { key: 'Enter' });
    expect(onSelect).toHaveBeenLastCalledWith(1);
    fireEvent.click(car);
    expect(onSelect).toHaveBeenLastCalledWith(2);
  });

  it('long labels are truncated and keep the full name in a title', () => {
    const long = 'Goods vehicle with a very long trailer name';
    const { container } = render(<HBarChart data={[{ label: long, value: 100 }]} valueLabel="Collection" />);
    const label = container.querySelector('.ds-chart__label')!;
    expect(label.textContent).toMatch(/…/);
    expect(label.querySelector('title')!.textContent).toBe(long);
  });

  it('short labels get no title', () => {
    const { container } = render(<HBarChart data={TYPES} valueLabel="Collection" />);
    expect(container.querySelector('.ds-chart__label title')).toBeNull();
  });

  it('wide: labels in a column left of the bars; narrow: labels above the bars', () => {
    const wide = render(<HBarChart data={TYPES} valueLabel="Collection" />);
    const wl = wide.container.querySelector('.ds-chart__label')!;
    const wb = wide.container.querySelector('.ds-chart__bar')!;
    expect(Number(wb.getAttribute('data-x'))).toBeGreaterThan(Number(wl.getAttribute('x')));
    wide.unmount();
    size.width = 360;
    const narrow = render(<HBarChart data={TYPES} valueLabel="Collection" />);
    const nl = narrow.container.querySelector('.ds-chart__label')!;
    const nb = narrow.container.querySelector('.ds-chart__bar')!;
    expect(Number(nl.getAttribute('x'))).toBe(Number(nb.getAttribute('data-x')) + 8);
    expect(Number(nl.getAttribute('y'))).toBeLessThan(Number(nb.getAttribute('data-y')));
  });

  it('empty data shows the empty text', () => {
    render(<HBarChart data={[]} valueLabel="Collection" emptyText="No passes for these filters" />);
    expect(screen.getByRole('status')).toHaveTextContent('No passes for these filters');
  });

  it('HBarTable has the same numbers', () => {
    render(<HBarTable data={TYPES} valueLabel="Collection" categoryLabel="Vehicle type" subLabel="Passes" />);
    const rows = screen.getAllByRole('row');
    expect(rows).toHaveLength(4);
    expect(within(rows[1]!).getAllByRole('cell').map((c) => c.textContent)).toEqual(['Bus (interstate)', '₹1,24,500', '830 passes']);
  });
});

describe('HourChart', () => {
  const hours = Array.from({ length: 24 }, (_, hour) => ({ hour, value: hour >= 6 && hour <= 22 ? 100 + hour : 0 }));

  it('draws 24 hour bars, with hour ranges in the names', () => {
    const { container } = render(<HourChart data={hours} valueLabel="Passes" />);
    expect(container.querySelectorAll('.ds-chart__bar')).toHaveLength(24);
    expect(screen.getByRole('img', { name: '10:00 to 11:00: 110 Passes' })).toBeInTheDocument();
  });

  it('fills missing hours with 0 and orders by hour', () => {
    const { container } = render(<HourChart data={[{ hour: 9, value: 5 }, { hour: 2, value: 3 }]} valueLabel="Passes" />);
    const m = marks(container);
    expect(m).toHaveLength(24);
    expect(m[2]!.getAttribute('aria-label')).toBe('02:00 to 03:00: 3 Passes');
    expect(m[0]!.getAttribute('aria-label')).toBe('00:00 to 01:00: 0 Passes');
  });

  it('narrow screens label fewer hours', () => {
    const wide = render(<HourChart data={hours} valueLabel="Passes" />);
    const n = wide.container.querySelectorAll('[data-xlabel]').length;
    wide.unmount();
    size.width = 360;
    const narrow = render(<HourChart data={hours} valueLabel="Passes" />);
    expect(narrow.container.querySelectorAll('[data-xlabel]').length).toBeLessThan(n);
  });

  it('HourTable has 24 rows', () => {
    render(<HourTable data={hours} valueLabel="Passes" />);
    expect(screen.getAllByRole('row')).toHaveLength(25);
    expect(screen.getByText('10:00 to 11:00')).toBeInTheDocument();
  });

  it('empty data shows the empty text', () => {
    render(<HourChart data={[]} valueLabel="Passes" emptyText="No passes in this range" />);
    expect(screen.getByRole('status')).toHaveTextContent('No passes in this range');
  });
});

describe('ChartCard', () => {
  it('"Show as table" swaps the chart for a table of the same numbers, and back', () => {
    const { container } = render(
      <ChartCard title="Collection over time" table={<TimeTable data={WEEK} valueLabel="Collection" format="rupees" labelHeader="Date" />}>
        <TimeChart data={WEEK} valueLabel="Collection" format="rupees" variant="bars" />
      </ChartCard>,
    );
    expect(screen.getByRole('heading', { name: 'Collection over time' })).toBeInTheDocument();
    const toggle = screen.getByRole('button', { name: 'Show as table' });
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    expect(container.querySelector('svg')).not.toBeNull();
    fireEvent.click(toggle);
    expect(container.querySelector('svg')).toBeNull();
    expect(screen.getByRole('table')).toBeInTheDocument();
    expect(screen.getByText('₹52,150')).toBeInTheDocument();
    const back = screen.getByRole('button', { name: 'Show as chart' });
    expect(back).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(back);
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('empty: the words in a status, no toggle, no chart', () => {
    const { container } = render(
      <ChartCard title="Busy hours" table={<p>t</p>} empty emptyText="No passes in this range">
        <svg />
      </ChartCard>,
    );
    expect(screen.getByRole('status')).toHaveTextContent('No passes in this range');
    expect(screen.queryByRole('button')).toBeNull();
    expect(container.querySelector('svg')).toBeNull();
    expect(container.querySelector('.ds-chartcard__empty')).not.toBeNull();
  });
});
