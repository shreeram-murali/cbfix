/**
 * Continuous colormaps as 256-entry lookup tables (see scripts/build-colormaps.ts for sources).
 * "target" maps are CVD-safe replacements; "source" maps are ones cbfix detects and replaces.
 */
import type { RGB } from '../color/types.ts';
import { COLORMAP_DATA } from './colormaps.generated.ts';

export type ColormapKind = 'sequential' | 'diverging' | 'cyclic';

export interface ColormapInfo {
  id: string;
  name: string;
  kind: ColormapKind;
  role: 'target' | 'source';
  /** Why a source map is a problem (shown in reports). */
  problem?: string;
  source: string;
}

export const COLORMAPS: readonly ColormapInfo[] = [
  {
    id: 'viridis',
    name: 'viridis',
    kind: 'sequential',
    role: 'target',
    source: 'van der Walt & Smith (2015), matplotlib',
  },
  {
    id: 'cividis',
    name: 'cividis',
    kind: 'sequential',
    role: 'target',
    source: 'Nuñez, Anderton & Renslow (2018), PLoS ONE 13(7)',
  },
  {
    id: 'magma',
    name: 'magma',
    kind: 'sequential',
    role: 'target',
    source: 'van der Walt & Smith (2015), matplotlib',
  },
  {
    id: 'inferno',
    name: 'inferno',
    kind: 'sequential',
    role: 'target',
    source: 'van der Walt & Smith (2015), matplotlib',
  },
  {
    id: 'sunset',
    name: 'Tol sunset',
    kind: 'diverging',
    role: 'target',
    source: 'P. Tol (2021), Colour Schemes',
  },
  {
    id: 'jet',
    name: 'jet',
    kind: 'sequential',
    role: 'source',
    problem:
      'rainbow colour scale: its lightness goes up and down, which creates false boundaries and hides the order of values',
    source: 'matplotlib',
  },
  {
    id: 'jet-matlab',
    name: 'jet (MATLAB)',
    kind: 'sequential',
    role: 'source',
    problem:
      'rainbow colour scale: its lightness goes up and down, which creates false boundaries and hides the order of values',
    source: 'MATLAB ≤ R2014a default',
  },
  {
    id: 'rainbow',
    name: 'rainbow',
    kind: 'sequential',
    role: 'source',
    problem:
      'rainbow colour scale: its lightness goes up and down, which creates false boundaries and hides the order of values',
    source: 'matplotlib',
  },
  {
    id: 'hsv',
    name: 'hsv',
    kind: 'cyclic',
    role: 'source',
    problem: 'hue wheel: red–green confusions; note the replacement is not cyclic',
    source: 'matplotlib',
  },
  {
    id: 'turbo',
    name: 'turbo',
    kind: 'sequential',
    role: 'source',
    problem: 'rainbow-like colour scale: its lightness goes up and down, which creates false boundaries',
    source: 'Mikhailov (2019), Google',
  },
  {
    id: 'RdYlGn',
    name: 'RdYlGn',
    kind: 'diverging',
    role: 'source',
    problem: 'red–green diverging: values on the two sides look alike to protanopes and deuteranopes',
    source: 'ColorBrewer',
  },
  {
    id: 'Spectral',
    name: 'Spectral',
    kind: 'diverging',
    role: 'source',
    problem: 'rainbow-like diverging map with red–green confusions',
    source: 'ColorBrewer',
  },
  {
    id: 'RdBu',
    name: 'RdBu',
    kind: 'diverging',
    role: 'source',
    problem: 'red–blue diverging: already fairly colour-blind friendly; replacing it is optional',
    source: 'ColorBrewer',
  },
];

const lutCache = new Map<string, Uint8Array>();

/** 256×3 bytes of sRGB values for a colormap. */
export function colormapLut(id: string): Uint8Array {
  let lut = lutCache.get(id);
  if (lut) return lut;
  const hex = COLORMAP_DATA[id];
  if (!hex) throw new Error(`Unknown colormap "${id}"`);
  lut = new Uint8Array(768);
  for (let i = 0; i < 768; i++) lut[i] = parseInt(hex.slice(2 * i, 2 * i + 2), 16);
  lutCache.set(id, lut);
  return lut;
}

/** Sample a colormap at t ∈ [0, 1] with linear interpolation between entries. */
export function sampleColormap(id: string, t: number): RGB {
  const lut = colormapLut(id);
  const x = Math.min(1, Math.max(0, t)) * 255;
  const i = Math.min(254, Math.floor(x));
  const f = x - i;
  const at = (k: number, c: number) => lut[k * 3 + c]!;
  return [0, 1, 2].map((c) => at(i, c) + (at(i + 1, c) - at(i, c)) * f) as RGB;
}

export function getColormap(id: string): ColormapInfo {
  const c = COLORMAPS.find((m) => m.id === id);
  if (!c) throw new Error(`Unknown colormap "${id}". Available: ${COLORMAPS.map((m) => m.id).join(', ')}`);
  return c;
}

export const DEFAULT_SEQUENTIAL_TARGET = 'viridis';
export const DEFAULT_DIVERGING_TARGET = 'sunset';
