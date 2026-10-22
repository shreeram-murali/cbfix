/**
 * Generate 256-entry colormap lookup tables into packages/core/src/palettes/colormaps.generated.ts.
 * Run with `npm run colormaps`. The output is committed so core has no runtime dependency.
 *
 * Sources:
 * - viridis, magma, inferno: d3-scale-chromatic, which embeds matplotlib's 256-entry tables
 *   (van der Walt & Smith, 2015).
 * - cividis, turbo: d3-scale-chromatic polynomial fits (Nuñez et al. 2018; Mikhailov 2019).
 * - RdYlGn, Spectral, RdBu: ColorBrewer 11-class schemes (Brewer, colorbrewer2.org) linearly
 *   interpolated in sRGB, which is how matplotlib builds them.
 * - jet, rainbow, hsv: matplotlib's analytic definitions (_cm.py); jet-matlab: MATLAB's jet.m.
 * - sunset: Paul Tol (2021) diverging scheme, 11 colours linearly interpolated as he recommends.
 */
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as d3 from 'd3-scale-chromatic';

type Fn = (t: number) => [number, number, number]; // 0–1 channels

const N = 256;

function fromD3(interp: (t: number) => string): Fn {
  return (t) => {
    const s = interp(t);
    const m = /rgb\((\d+), (\d+), (\d+)\)/.exec(s);
    if (m) return [Number(m[1]) / 255, Number(m[2]) / 255, Number(m[3]) / 255];
    const hex = s.replace('#', '');
    return [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];
  };
}

function linearSegments(hexes: readonly string[]): Fn {
  const cols = hexes.map((h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255));
  return (t) => {
    const x = t * (cols.length - 1);
    const i = Math.min(cols.length - 2, Math.floor(x));
    const f = x - i;
    return [0, 1, 2].map((k) => cols[i]![k]! + (cols[i + 1]![k]! - cols[i]![k]!) * f) as [
      number,
      number,
      number,
    ];
  };
}

/** matplotlib LinearSegmentedColormap segment data: [x, y0, y1] triples per channel. */
function segmentData(data: Record<'red' | 'green' | 'blue', [number, number, number][]>): Fn {
  const channel = (segs: [number, number, number][], t: number) => {
    for (let i = 0; i < segs.length - 1; i++) {
      const [x0, , y0] = segs[i]!;
      const [x1, y1] = segs[i + 1]!;
      if (t >= x0 && t <= x1) return x1 === x0 ? y1 : y0 + ((t - x0) / (x1 - x0)) * (y1 - y0);
    }
    return segs[segs.length - 1]![1];
  };
  return (t) => [channel(data.red, t), channel(data.green, t), channel(data.blue, t)];
}

// matplotlib/_cm.py _jet_data
const jet = segmentData({
  red: [
    [0, 0, 0],
    [0.35, 0, 0],
    [0.66, 1, 1],
    [0.89, 1, 1],
    [1, 0.5, 0.5],
  ],
  green: [
    [0, 0, 0],
    [0.125, 0, 0],
    [0.375, 1, 1],
    [0.64, 1, 1],
    [0.91, 0, 0],
    [1, 0, 0],
  ],
  blue: [
    [0, 0.5, 0.5],
    [0.11, 1, 1],
    [0.34, 1, 1],
    [0.65, 0, 0],
    [1, 0, 0],
  ],
});

// matplotlib/_cm.py _hsv_data
const hsv = segmentData({
  red: [
    [0, 1, 1],
    [0.15873, 1, 1],
    [0.174603, 0.96875, 0.96875],
    [0.333333, 0.03125, 0.03125],
    [0.349206, 0, 0],
    [0.666667, 0, 0],
    [0.68254, 0.03125, 0.03125],
    [0.84127, 0.96875, 0.96875],
    [0.857143, 1, 1],
    [1, 1, 1],
  ],
  green: [
    [0, 0, 0],
    [0.15873, 0.9375, 0.9375],
    [0.174603, 1, 1],
    [0.507937, 1, 1],
    [0.666667, 0.0625, 0.0625],
    [0.68254, 0, 0],
    [1, 0, 0],
  ],
  blue: [
    [0, 0, 0],
    [0.333333, 0, 0],
    [0.349206, 0.0625, 0.0625],
    [0.507937, 1, 1],
    [0.84127, 1, 1],
    [0.857143, 0.9375, 0.9375],
    [1, 0.09375, 0.09375],
  ],
});

// matplotlib/_cm.py _rainbow_data (gnuplot palette functions 33, 13, 10)
const rainbow: Fn = (x) =>
  [Math.abs(2 * x - 0.5), Math.sin(Math.PI * x), Math.cos((Math.PI * x) / 2)].map((v) =>
    Math.min(1, Math.max(0, v)),
  ) as [number, number, number];

/** MATLAB jet.m (R2014a and earlier default), m = 256. */
function matlabJet(): Fn {
  const m = N;
  const n = Math.ceil(m / 4);
  const u: number[] = [];
  for (let i = 1; i <= n; i++) u.push(i / n);
  for (let i = 1; i <= n - 1; i++) u.push(1);
  for (let i = n; i >= 1; i--) u.push(i / n);
  const g0 = Math.ceil(n / 2) - (m % 4 === 1 ? 1 : 0);
  const table = Array.from({ length: m }, () => [0, 0, 0]);
  u.forEach((v, k) => {
    const g = g0 + k + 1; // 1-based
    const r = g + n;
    const b = g - n;
    if (g >= 1 && g <= m) table[g - 1]![1] = v;
    if (r >= 1 && r <= m) table[r - 1]![0] = v;
    if (b >= 1 && b <= m) table[b - 1]![2] = v;
  });
  return (t) => table[Math.round(t * (m - 1))] as [number, number, number];
}

const brewer11 = (scheme: readonly (readonly string[])[]) => linearSegments(scheme[11]!);

const maps: Record<string, Fn> = {
  viridis: fromD3(d3.interpolateViridis),
  cividis: fromD3(d3.interpolateCividis),
  magma: fromD3(d3.interpolateMagma),
  inferno: fromD3(d3.interpolateInferno),
  sunset: linearSegments([
    '#364B9A',
    '#4A7BB7',
    '#6EA6CD',
    '#98CAE1',
    '#C2E4EF',
    '#EAECCC',
    '#FEDA8B',
    '#FDB366',
    '#F67E4B',
    '#DD3D2D',
    '#A50026',
  ]),
  jet,
  'jet-matlab': matlabJet(),
  rainbow,
  hsv,
  turbo: fromD3(d3.interpolateTurbo),
  RdYlGn: brewer11(d3.schemeRdYlGn),
  Spectral: brewer11(d3.schemeSpectral),
  RdBu: brewer11(d3.schemeRdBu),
};

const toHex = (v: number) =>
  Math.round(Math.min(1, Math.max(0, v)) * 255)
    .toString(16)
    .padStart(2, '0');

const lines = Object.entries(maps).map(([name, fn]) => {
  let s = '';
  for (let i = 0; i < N; i++)
    s += fn(i / (N - 1))
      .map(toHex)
      .join('');
  return `  ${JSON.stringify(name)}:\n    '${s}',`;
});

const out = `// Generated by scripts/build-colormaps.ts — do not edit by hand. Run \`npm run colormaps\`.
// Each value is 256 RGB entries as concatenated 6-digit hex (1536 characters).
export const COLORMAP_DATA: Record<string, string> = {
${lines.join('\n')}
};
`;

const target = fileURLToPath(
  new URL('../packages/core/src/palettes/colormaps.generated.ts', import.meta.url),
);
writeFileSync(target, out);
console.log(`Wrote ${Object.keys(maps).length} colormaps to ${target}`);
