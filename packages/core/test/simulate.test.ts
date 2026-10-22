import { describe, it, expect } from 'vitest';
import {
  simulate,
  simulateColor,
  machadoMatrix,
  deltaE,
  PALETTES,
  COLORMAPS,
  colormapLut,
  sampleColormap,
  parseRgb,
  type RGB,
} from '../src/index.ts';
import { MACHADO_PROTAN, MACHADO_DEUTAN, MACHADO_TRITAN } from '../src/simulate/machado.ts';

describe('Machado matrices', () => {
  for (const [name, table] of [
    ['protan', MACHADO_PROTAN],
    ['deutan', MACHADO_DEUTAN],
    ['tritan', MACHADO_TRITAN],
  ] as const) {
    it(`${name}: 11 matrices whose rows sum to 1 (white stays white)`, () => {
      expect(table).toHaveLength(11);
      for (const m of table) {
        for (let r = 0; r < 3; r++) expect(m[r * 3]! + m[r * 3 + 1]! + m[r * 3 + 2]!).toBeCloseTo(1, 5);
      }
    });
  }

  it('interpolates between severity steps', () => {
    const m = machadoMatrix('protan', 0.05);
    expect(m[0]).toBeCloseTo((1 + 0.856167) / 2, 6);
    expect(machadoMatrix('deutan', 1)[0]).toBe(0.367322);
    expect(machadoMatrix('tritan', 0)).toEqual([1, 0, 0, 0, 1, 0, 0, 0, 1]);
  });
});

describe('simulateColor', () => {
  it('leaves greys unchanged in every view', () => {
    for (const view of ['protan', 'deutan', 'tritan', 'grey'] as const) {
      const g = simulateColor([128, 128, 128], view);
      for (const c of g) expect(c).toBeCloseTo(128, 0);
    }
  });

  it('makes classic red/green confusions nearly identical for deuteranopes', () => {
    // matplotlib tab10 green and red
    const green = parseRgb('#2ca02c');
    const red = parseRgb('#d62728');
    const normal = deltaE(green, red);
    const deutan = deltaE(simulateColor(green, 'deutan'), simulateColor(red, 'deutan'));
    expect(normal).toBeGreaterThan(40);
    expect(deutan).toBeLessThan(normal / 3);
  });

  it('keeps Okabe–Ito blue and orange distinct for everyone', () => {
    const blue = parseRgb('#0072B2');
    const orange = parseRgb('#E69F00');
    for (const view of ['protan', 'deutan', 'tritan'] as const) {
      expect(deltaE(simulateColor(blue, view), simulateColor(orange, view))).toBeGreaterThan(20);
    }
  });

  it('greyscale gives equal channels', () => {
    const [r, g, b] = simulateColor([200, 30, 90], 'grey');
    expect(r).toBeCloseTo(g, 9);
    expect(g).toBeCloseTo(b, 9);
  });

  it('severity 0 is the identity', () => {
    const c: RGB = [200, 30, 90];
    const s = simulateColor(c, 'protan', 0);
    for (let k = 0; k < 3; k++) expect(s[k]).toBeCloseTo(c[k]!, 6);
  });
});

describe('simulate (image)', () => {
  it('matches simulateColor per pixel and keeps alpha', () => {
    const data = new Uint8ClampedArray([255, 0, 0, 255, 0, 255, 0, 128, 10, 20, 30, 0, 255, 0, 0, 255]);
    const out = simulate({ width: 2, height: 2, data }, 'deutan');
    const expected = simulateColor([255, 0, 0], 'deutan').map(Math.round);
    for (let k = 0; k < 3; k++) expect(Math.abs(out.data[k]! - expected[k]!)).toBeLessThanOrEqual(1);
    expect([out.data[3], out.data[7], out.data[11]]).toEqual([255, 128, 0]);
    expect(Array.from(out.data.slice(12, 16))).toEqual(Array.from(out.data.slice(0, 4)));
    expect(data[0]).toBe(255); // input untouched
  });
});

describe('palettes', () => {
  it('have valid hex colours and ids', () => {
    for (const p of PALETTES) {
      expect(p.colors.length).toBeGreaterThanOrEqual(p.maxRecommended);
      for (const c of p.colors) expect(c).toMatch(/^#[0-9A-F]{6}$/);
    }
    expect(PALETTES.map((p) => p.id)).toContain('okabe-ito');
  });

  it('every colormap has a 256-entry LUT', () => {
    for (const m of COLORMAPS) expect(colormapLut(m.id)).toHaveLength(768);
    expect(sampleColormap('viridis', 0).map(Math.round)).toEqual([0x44, 0x01, 0x54]);
    expect(sampleColormap('viridis', 1).map(Math.round)).toEqual([0xfd, 0xe7, 0x25]);
    expect(sampleColormap('jet', 0.5).map(Math.round)).toEqual([124, 255, 124]);
  });
});
