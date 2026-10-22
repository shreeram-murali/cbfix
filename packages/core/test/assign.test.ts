import { describe, it, expect } from 'vitest';
import { hungarian, assignColors, parseRgb, snippet, SNIPPET_LANGS, type RGB } from '../src/index.ts';

const src = (...hex: string[]): { rgb: RGB; weight: number }[] =>
  hex.map((h, i) => ({ rgb: parseRgb(h), weight: 10 - i }));
const TAB10 = ['#1f77b4', '#ff7f0e', '#2ca02c', '#d62728', '#9467bd'];

function permutations(n: number): number[][] {
  if (n === 1) return [[0]];
  return permutations(n - 1).flatMap((p) =>
    Array.from({ length: n }, (_, i) => [...p.slice(0, i), n - 1, ...p.slice(i)]),
  );
}

describe('hungarian', () => {
  it('finds the optimum (vs brute force) on random square matrices', () => {
    let seed = 7;
    const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 10;
    for (let trial = 0; trial < 30; trial++) {
      const n = 2 + (trial % 5);
      const cost = Array.from({ length: n }, () => Array.from({ length: n }, rand));
      const res = hungarian(cost);
      const total = res.reduce((s, c, r) => s + cost[r]![c]!, 0);
      const best = Math.min(...permutations(n).map((p) => p.reduce((s, c, r) => s + cost[r]![c]!, 0)));
      expect(total).toBeCloseTo(best, 9);
      expect(new Set(res).size).toBe(n);
    }
  });

  it('handles rectangular matrices', () => {
    expect(hungarian([[5, 1, 9]])).toEqual([1]);
    expect(
      hungarian([
        [1, 2, 3],
        [3, 1, 2],
      ]),
    ).toEqual([0, 1]);
  });
});

describe('assignColors', () => {
  it('keeps hues similar: blue stays blue, red becomes vermillion', () => {
    const a = assignColors(src(...TAB10.slice(0, 4)));
    expect(a.paletteId).toBe('okabe-ito');
    expect(['#0072b2', '#56b4e9']).toContain(a.mapping['#1f77b4']);
    expect(a.mapping['#d62728']).toBe('#d55e00');
    expect(a.mapping['#ff7f0e']).toBe('#e69f00');
    expect(a.after.verdict).toBe('pass');
  });

  it('avoids the low-contrast yellow unless needed', () => {
    const six = assignColors(src('#1f77b4', '#ff7f0e', '#2ca02c', '#d62728', '#9467bd', '#8c564b'));
    expect(Object.values(six.mapping)).not.toContain('#f0e442');
    const seven = assignColors(
      src('#1f77b4', '#ff7f0e', '#2ca02c', '#d62728', '#9467bd', '#8c564b', '#e377c2'),
    );
    expect(Object.values(seven.mapping)).toContain('#f0e442');
    expect(seven.warnings.map((w) => w.code)).toContain('low-contrast-used');
  });

  it('preserves neutrals and the preserve list; overrides win', () => {
    const a = assignColors(src('#1f77b4', '#d62728', '#000000', '#7f7f7f', '#2ca02c'), {
      overrides: { '#2ca02c': '#009E73' },
      preserve: ['#1f77b4'],
    });
    const by = Object.fromEntries(a.entries.map((e) => [e.source, e]));
    expect(by['#000000']!.reason).toBe('preserved');
    expect(by['#7f7f7f']!.reason).toBe('preserved');
    expect(by['#1f77b4']!.reason).toBe('preserved');
    expect(by['#2ca02c']).toMatchObject({ reason: 'override', target: '#009e73' });
    expect(by['#d62728']!.reason).toBe('palette');
    // The override's colour isn't reused for another source.
    expect(by['#d62728']!.target).not.toBe('#009e73');
  });

  it('moves to a larger palette when the figure has many colours', () => {
    const many = ['#1f77b4', '#ff7f0e', '#2ca02c', '#d62728', '#9467bd', '#8c564b', '#e377c2', '#bcbd22'];
    const a = assignColors(src(...many));
    expect(a.paletteId).toBe('tol-muted');
    expect(a.warnings[0]).toMatchObject({ code: 'palette-upgraded', params: { to: 'Paul Tol muted' } });
  });

  it('warns and leaves the least-used colours when even the largest palette is too small', () => {
    const many = Array.from({ length: 11 }, (_, i) => `hsl(${i * 33}, 80%, 45%)`);
    const a = assignColors(many.map((h, i) => ({ rgb: parseRgb(h), weight: 20 - i })));
    expect(a.entries.filter((e) => e.reason === 'unassigned')).toHaveLength(2);
    expect(a.warnings.map((w) => w.code)).toContain('too-many-colours');
  });

  it('frequency strategy gives the most-used colour the first palette slot', () => {
    const a = assignColors(
      [
        { rgb: parseRgb('#2ca02c'), weight: 1 },
        { rgb: parseRgb('#d62728'), weight: 100 },
      ],
      { strategy: 'frequency' },
    );
    const by = Object.fromEntries(a.entries.map((e) => [e.source, e.target]));
    const order = ['#e69f00', '#56b4e9', '#009e73', '#f0e442', '#0072b2', '#d55e00', '#cc79a7'];
    expect(order.indexOf(by['#d62728']!)).toBeLessThan(order.indexOf(by['#2ca02c']!));
  });

  it('respects an explicit palette', () => {
    const a = assignColors(src('#1f77b4', '#d62728'), { palette: 'tol-high-contrast' });
    expect(Object.values(a.mapping).every((c) => ['#004488', '#ddaa33', '#bb5566'].includes(c))).toBe(true);
  });
});

describe('snippets', () => {
  it('generates code for every language', () => {
    for (const { id } of SNIPPET_LANGS) {
      const code = snippet(id, {
        colors: ['#E69F00', '#56B4E9'],
        paletteName: 'Okabe–Ito',
        colormap: 'viridis',
      });
      expect(code).toContain('E69F00');
      expect(code.length).toBeGreaterThan(50);
    }
    expect(snippet('matplotlib', { colors: ['#E69F00'] })).toContain('cycler(color=colors)');
    expect(snippet('ggplot2', { colors: ['#E69F00'] })).toContain('scale_colour_manual(values = cb_colours)');
    expect(snippet('matlab', { colors: ['#E69F00'] })).toContain('0.902 0.624 0.000');
    expect(snippet('matplotlib', { colormap: 'sunset' })).toContain('LinearSegmentedColormap');
  });
});

describe('assignColors with overrides', () => {
  it('keeps hue similarity for the other colours when one is overridden', () => {
    const src = ['#1f77b4', '#ff7f0e', '#2ca02c', '#d62728'].map((h) => ({ rgb: parseRgb(h), weight: 1 }));
    const a = assignColors(src, { overrides: { '#1f77b4': '#000000' } });
    expect(a.mapping).toMatchObject({ '#ff7f0e': '#e69f00', '#2ca02c': '#009e73', '#d62728': '#d55e00' });
    expect(a.after.verdict).toBe('pass');
  });
});
