import { describe, it, expect } from 'vitest';
import sharp from 'sharp';
import {
  analyzeRasterImage,
  planRasterFix,
  applyRasterFix,
  projectOnColormap,
  checkColormap,
  detectColormap,
  sampleColormap,
  rgbToOklab,
  daltonizeColor,
  swapRgColor,
  simulateColor,
  deltaE,
  type RasterImage,
  type RGB,
} from '../src/index.ts';

async function load(name: string): Promise<RasterImage> {
  const path = new URL(`../../../fixtures/png/${name}.png`, import.meta.url).pathname;
  const { data, info } = await sharp(path).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return {
    width: info.width,
    height: info.height,
    data: new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength),
  };
}

describe('colormap projection', () => {
  it('recovers t for colours on the curve', () => {
    for (const t of [0, 0.13, 0.5, 0.77, 1]) {
      const p = projectOnColormap(rgbToOklab(sampleColormap('jet', t)), 'jet');
      expect(p.t).toBeCloseTo(t, 2);
      expect(p.distance).toBeLessThan(0.005);
    }
  });

  it('detects jet from a synthetic histogram, and not from a categorical palette', () => {
    const jet = Array.from({ length: 50 }, (_, i) => ({ rgb: sampleColormap('jet', i / 49), count: 10 }));
    const det = detectColormap(jet);
    expect(det.detected).toBe(true);
    expect(['jet', 'jet-matlab']).toContain(det.best!.id);
    const okabe = (['#E69F00', '#56B4E9', '#009E73', '#D55E00'] as const).map((h) => ({
      rgb: [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as RGB,
      count: 100,
    }));
    expect(detectColormap(okabe).detected).toBe(false);
  });
});

describe('colormap check', () => {
  it.each([
    ['viridis', 'pass'],
    ['cividis', 'pass'],
    ['sunset', 'pass'],
    ['RdBu', 'pass'],
    ['jet', 'warn'],
    ['turbo', 'warn'],
    ['RdYlGn', 'fail'],
    ['Spectral', 'fail'],
    ['hsv', 'fail'],
  ])('%s → %s', (id, verdict) => {
    expect(checkColormap(id).verdict).toBe(verdict);
  });
});

describe('raster pipeline', () => {
  it('jet heatmap: detected, classified continuous, remapped to viridis everywhere', async () => {
    const img = await load('heatmap-jet');
    const a = analyzeRasterImage(img);
    expect(a.classification.kind).toBe('continuous');
    expect(['jet', 'jet-matlab']).toContain(a.detection.best!.id);
    const plan = planRasterFix(a);
    expect(plan.mode).toBe('continuous');
    expect(plan.colormap).toMatchObject({ to: 'viridis' });
    expect(plan.colormap!.after.verdict).toBe('pass');
    const r = applyRasterFix(img, a, plan);
    expect(r.unexplained).toBeLessThan(0.01);
    // The fixed figure is recognised as viridis and needs no further change.
    const again = analyzeRasterImage(r.image);
    expect(again.detection.best!.id).toBe('viridis');
    expect(planRasterFix(again).mode).toBe('none');
    expect(planRasterFix(again).notices.map((n) => n.code)).toContain('colormap-already-safe');
    // Background and black frame untouched.
    expect(Array.from(r.image.data.slice(0, 4))).toEqual([255, 255, 255, 255]);
  });

  it('uses the requested target colormap', async () => {
    const a = analyzeRasterImage(await load('heatmap-jet'));
    expect(planRasterFix(a, { colormap: 'cividis' }).colormap!.to).toBe('cividis');
  });

  it('categorical figures still take the categorical path', async () => {
    const a = analyzeRasterImage(await load('bar-matplotlib-72dpi'));
    expect(a.classification.kind).toBe('categorical');
    expect(planRasterFix(a).mode).toBe('categorical');
  });

  it('photos are not recoloured in auto mode, but can be daltonized on request', async () => {
    const img = await load('photo-like');
    const a = analyzeRasterImage(img);
    expect(planRasterFix(a).mode).toBe('none');
    const plan = planRasterFix(a, { mode: 'daltonize' });
    expect(plan.notices[0]!.code).toBe('daltonize-limits');
    const r = applyRasterFix(img, a, plan);
    expect(r.image.data).not.toEqual(img.data);
  });
});

describe('photo transforms', () => {
  it('swap-rg turns red into magenta and keeps green', () => {
    expect(swapRgColor([255, 0, 0])).toEqual([255, 0, 255]);
    expect(swapRgColor([0, 200, 0])).toEqual([0, 200, 0]);
    expect(swapRgColor([255, 255, 0])).toEqual([255, 255, 255]);
  });

  it('swap-rg makes red and green distinguishable for deuteranopes', () => {
    const red: RGB = [200, 0, 0];
    const green: RGB = [0, 120, 0];
    const before = deltaE(simulateColor(red, 'deutan'), simulateColor(green, 'deutan'));
    const after = deltaE(
      simulateColor(swapRgColor(red), 'deutan'),
      simulateColor(swapRgColor(green), 'deutan'),
    );
    expect(after).toBeGreaterThan(before * 2);
  });

  it('daltonize increases red–green separation for deuteranopes and leaves greys alone', () => {
    const red: RGB = [200, 60, 60];
    const green: RGB = [80, 160, 60];
    const before = deltaE(simulateColor(red, 'deutan'), simulateColor(green, 'deutan'));
    const after = deltaE(
      simulateColor(daltonizeColor(red), 'deutan'),
      simulateColor(daltonizeColor(green), 'deutan'),
    );
    expect(after).toBeGreaterThan(before);
    const grey = daltonizeColor([120, 120, 120]);
    grey.forEach((v) => expect(Math.abs(v - 120)).toBeLessThanOrEqual(1));
  });
});

describe('heatmap filling the whole image', () => {
  it('remaps every pixel even when the border colour is a data colour', async () => {
    // A jet gradient with no white margin: the "background" (border mode) is jet's dark blue.
    const width = 64;
    const height = 48;
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const edge = x < 4 || y < 4 || x >= width - 4 || y >= height - 4;
        const t = edge ? 0.05 : (x / width) * 0.9 + 0.05;
        const [r, g, b] = sampleColormap('jet', t).map(Math.round);
        data.set([r!, g!, b!, 255], (y * width + x) * 4);
      }
    }
    const img = { width, height, data };
    const a = analyzeRasterImage(img);
    const plan = planRasterFix(a);
    expect(plan.mode).toBe('continuous');
    const r = applyRasterFix(img, a, plan);
    // The border pixels must be remapped too (they would stay jet blue if treated as background).
    const corner = Array.from(r.image.data.slice(0, 3));
    expect(corner).toEqual(sampleColormap('viridis', 0.05).map(Math.round));
  });
});
