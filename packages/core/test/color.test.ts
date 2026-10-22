import { describe, it, expect } from 'vitest';
import {
  ciede2000,
  rgbToLab,
  labToRgb,
  rgbToOklab,
  oklabToRgb,
  rgbToOklch,
  srgbToLinearChannel,
  linearToSrgbChannel,
  linearToSrgb8,
  contrastRatio,
  type RGB,
  type Vec3,
} from '../src/index.ts';

// Sharma, Wu & Dalal (2005), Table 1: [L1, a1, b1, L2, a2, b2, ΔE00]
const SHARMA: number[][] = [
  [50, 2.6772, -79.7751, 50, 0, -82.7485, 2.0425],
  [50, 3.1571, -77.2803, 50, 0, -82.7485, 2.8615],
  [50, 2.8361, -74.02, 50, 0, -82.7485, 3.4412],
  [50, -1.3802, -84.2814, 50, 0, -82.7485, 1.0],
  [50, -1.1848, -84.8006, 50, 0, -82.7485, 1.0],
  [50, -0.9009, -85.5211, 50, 0, -82.7485, 1.0],
  [50, 0, 0, 50, -1, 2, 2.3669],
  [50, -1, 2, 50, 0, 0, 2.3669],
  [50, 2.49, -0.001, 50, -2.49, 0.0009, 7.1792],
  [50, 2.49, -0.001, 50, -2.49, 0.001, 7.1792],
  [50, 2.49, -0.001, 50, -2.49, 0.0011, 7.2195],
  [50, 2.49, -0.001, 50, -2.49, 0.0012, 7.2195],
  [50, -0.001, 2.49, 50, 0.0009, -2.49, 4.8045],
  [50, -0.001, 2.49, 50, 0.001, -2.49, 4.8045],
  [50, -0.001, 2.49, 50, 0.0011, -2.49, 4.7461],
  [50, 2.5, 0, 50, 0, -2.5, 4.3065],
  [50, 2.5, 0, 73, 25, -18, 27.1492],
  [50, 2.5, 0, 61, -5, 29, 22.8977],
  [50, 2.5, 0, 56, -27, -3, 31.903],
  [50, 2.5, 0, 58, 24, 15, 19.4535],
  [50, 2.5, 0, 50, 3.1736, 0.5854, 1.0],
  [50, 2.5, 0, 50, 3.2972, 0, 1.0],
  [50, 2.5, 0, 50, 1.8634, 0.5757, 1.0],
  [50, 2.5, 0, 50, 3.2592, 0.335, 1.0],
  [60.2574, -34.0099, 36.2677, 60.4626, -34.1751, 39.4387, 1.2644],
  [63.0109, -31.0961, -5.8663, 62.8187, -29.7946, -4.0864, 1.263],
  [61.2901, 3.7196, -5.3901, 61.4292, 2.248, -4.962, 1.8731],
  [35.0831, -44.1164, 3.7933, 35.0232, -40.0716, 1.5901, 1.8645],
  [22.7233, 20.0904, -46.694, 23.0331, 14.973, -42.5619, 2.0373],
  [36.4612, 47.858, 18.3852, 36.2715, 50.5065, 21.2231, 1.4146],
  [90.8027, -2.0831, 1.441, 91.1528, -1.6435, 0.0447, 1.4441],
  [90.9257, -0.5406, -0.9208, 88.6381, -0.8985, -0.7239, 1.5381],
  [6.7747, -0.2908, -2.4247, 5.8714, -0.0985, -2.2286, 0.6377],
  [2.0776, 0.0795, -1.135, 0.9033, -0.0636, -0.5514, 0.9082],
];

describe('CIEDE2000 (Sharma et al. 2005 test data)', () => {
  SHARMA.forEach((row, i) => {
    it(`pair ${i + 1}`, () => {
      const [L1, a1, b1, L2, a2, b2, expected] = row as [
        number,
        number,
        number,
        number,
        number,
        number,
        number,
      ];
      expect(ciede2000([L1, a1, b1], [L2, a2, b2])).toBeCloseTo(expected, 4);
      // symmetric
      expect(ciede2000([L2, a2, b2], [L1, a1, b1])).toBeCloseTo(expected, 4);
    });
  });
});

describe('sRGB transfer function', () => {
  it('matches the piecewise definition at the breakpoint and ends', () => {
    expect(srgbToLinearChannel(0)).toBe(0);
    expect(srgbToLinearChannel(1)).toBeCloseTo(1, 12);
    expect(srgbToLinearChannel(0.04045)).toBeCloseTo(0.04045 / 12.92, 12);
    expect(srgbToLinearChannel(0.5)).toBeCloseTo(0.214041, 6);
  });
  it('round-trips every 8-bit value', () => {
    for (let i = 0; i < 256; i++) {
      expect(linearToSrgbChannel(srgbToLinearChannel(i / 255)) * 255).toBeCloseTo(i, 9);
      expect(linearToSrgb8(srgbToLinearChannel(i / 255))).toBe(i);
    }
  });
});

describe('CIELAB (D65)', () => {
  const cases: [RGB, Vec3][] = [
    // Reference values: Bruce Lindbloom's calculator, sRGB, D65.
    [
      [255, 255, 255],
      [100, 0, 0],
    ],
    [
      [0, 0, 0],
      [0, 0, 0],
    ],
    [
      [255, 0, 0],
      [53.2408, 80.0925, 67.2032],
    ],
    [
      [0, 255, 0],
      [87.7347, -86.1827, 83.1793],
    ],
    [
      [0, 0, 255],
      [32.297, 79.1875, -107.8602],
    ],
    [
      [128, 128, 128],
      [53.585, 0, 0],
    ],
  ];
  for (const [rgb, lab] of cases) {
    it(`rgb(${rgb.join(',')})`, () => {
      const got = rgbToLab(rgb);
      for (let k = 0; k < 3; k++) expect(got[k]).toBeCloseTo(lab[k]!, 2);
    });
  }
  it('round-trips', () => {
    for (const rgb of [
      [12, 200, 77],
      [230, 159, 0],
      [86, 180, 233],
      [1, 2, 3],
    ] as RGB[]) {
      const back = labToRgb(rgbToLab(rgb));
      for (let k = 0; k < 3; k++) expect(back[k]).toBeCloseTo(rgb[k]!, 3);
    }
  });
});

describe('OKLab', () => {
  it('matches Ottosson / CSS Color 4 reference values', () => {
    const white = rgbToOklab([255, 255, 255]);
    expect(white[0]).toBeCloseTo(1, 4);
    expect(white[1]).toBeCloseTo(0, 4);
    expect(white[2]).toBeCloseTo(0, 4);
    const red = rgbToOklab([255, 0, 0]);
    expect(red[0]).toBeCloseTo(0.62796, 4);
    expect(red[1]).toBeCloseTo(0.22486, 4);
    expect(red[2]).toBeCloseTo(0.12585, 4);
    const blue = rgbToOklab([0, 0, 255]);
    expect(blue[0]).toBeCloseTo(0.45201, 4);
    expect(blue[1]).toBeCloseTo(-0.03246, 4);
    expect(blue[2]).toBeCloseTo(-0.31153, 4);
  });
  it('round-trips', () => {
    for (const rgb of [
      [12, 200, 77],
      [230, 159, 0],
      [255, 255, 0],
      [0, 0, 0],
    ] as RGB[]) {
      const back = oklabToRgb(rgbToOklab(rgb));
      for (let k = 0; k < 3; k++) expect(back[k]).toBeCloseTo(rgb[k]!, 3);
    }
  });
  it('gives hue in degrees and zero chroma for greys', () => {
    const [, C] = rgbToOklch([120, 120, 120]);
    expect(C).toBeLessThan(1e-6);
    const [, , h] = rgbToOklch([255, 0, 0]);
    expect(h).toBeCloseTo(29.23, 1);
  });
});

describe('contrast ratio', () => {
  it('matches WCAG examples', () => {
    expect(contrastRatio([0, 0, 0], [255, 255, 255])).toBeCloseTo(21, 6);
    expect(contrastRatio([255, 255, 255], [255, 255, 255])).toBe(1);
    expect(contrastRatio([118, 118, 118], [255, 255, 255])).toBeCloseTo(4.54, 2);
  });
});
