import { describe, it, expect } from 'vitest';
import sharp from 'sharp';
import {
  extractRasterColors,
  classifyRaster,
  assignColors,
  anchorsFromMapping,
  recolorRaster,
  recolorPixel,
  blendFit,
  deltaE,
  parseRgb,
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

const TAB10 = ['#1f77b4', '#ff7f0e', '#2ca02c', '#d62728', '#9467bd'];

function fixImage(img: RasterImage) {
  const ex = extractRasterColors(img);
  const a = assignColors(
    [...ex.clusters, ...ex.neutrals].map((c) => ({ rgb: c.rgb, weight: c.count })),
    { background: ex.background },
  );
  const r = recolorRaster(img, anchorsFromMapping(ex, a.mapping));
  return { ex, a, r };
}

describe('blendFit', () => {
  it('recovers the blend weight of an antialiased pixel', () => {
    const red: RGB = [214, 39, 40];
    const white: RGB = [255, 255, 255];
    const mix: RGB = [0.3 * 214 + 0.7 * 255, 0.3 * 39 + 0.7 * 255, 0.3 * 40 + 0.7 * 255];
    const fit = blendFit(mix, red, white);
    expect(fit.t).toBeCloseTo(0.3, 6);
    expect(fit.residual).toBeLessThan(1e-9);
  });

  it('rebuilds a blend with the mapped colours', () => {
    const anchors = [
      { source: [214, 39, 40] as RGB, target: [213, 94, 0] as RGB },
      { source: [255, 255, 255] as RGB, target: [255, 255, 255] as RGB },
    ];
    const out = recolorPixel([234.5, 147, 147.5], anchors, 7)!; // 50% red on white
    expect(out).toEqual([234, 175, 128]); // 50% vermillion on white (rounded)
  });
});

describe('raster extraction', () => {
  for (const name of [
    'line-matplotlib-72dpi',
    'line-matplotlib-300dpi',
    'bar-matplotlib-72dpi',
    'bar-matplotlib-300dpi',
  ]) {
    it(`${name}: finds the tab10 colours and calls it categorical`, async () => {
      const img = await load(name);
      const ex = extractRasterColors(img);
      const expected = name.startsWith('line') ? TAB10.slice(0, 4) : TAB10;
      expect(ex.clusters).toHaveLength(expected.length);
      for (const hex of expected) {
        const nearest = Math.min(...ex.clusters.map((c) => deltaE(c.rgb, parseRgb(hex))));
        expect(nearest).toBeLessThan(1);
      }
      expect(ex.background).toEqual([255, 255, 255]);
      const cls = classifyRaster(ex);
      expect(cls.kind).toBe('categorical');
      expect(cls.confidence).toBeGreaterThan(0.95);
    });
  }

  it('calls a smooth many-colour image photographic', async () => {
    const ex = extractRasterColors(await load('photo-like'));
    expect(classifyRaster(ex).kind).toBe('photographic');
  });

  it('ignores transparent pixels', () => {
    const data = new Uint8ClampedArray(4 * 100);
    for (let i = 0; i < 100; i++) data.set(i < 50 ? [255, 0, 0, 0] : [0, 114, 178, 255], i * 4);
    const ex = extractRasterColors({ width: 10, height: 10, data });
    expect(ex.clusters.map((c) => c.hex)).toEqual(['#0072b2']);
  });
});

describe('raster recolouring (fixture → fixed → check passes)', () => {
  for (const name of ['line-matplotlib-72dpi', 'line-matplotlib-300dpi', 'bar-matplotlib-300dpi']) {
    it(name, async () => {
      const img = await load(name);
      const { a, r } = fixImage(img);
      expect(a.before.verdict).toBe('fail');
      expect(a.after.verdict).toBe('pass');
      expect(r.unexplained).toBeLessThan(0.02);
      expect(r.image.width).toBe(img.width);
      // Alpha untouched
      for (let i = 3; i < img.data.length; i += 4 * 1031) expect(r.image.data[i]).toBe(img.data[i]);
      // Re-extracting the result finds the assigned colours, not the originals.
      const after = extractRasterColors(r.image).clusters;
      for (const target of Object.values(a.mapping)) {
        expect(Math.min(...after.map((c) => deltaE(c.rgb, parseRgb(target))))).toBeLessThan(1);
      }
      // …and nothing else: every remaining colour is one of the targets.
      const targets = Object.values(a.mapping).map(parseRgb);
      for (const c of after) expect(Math.min(...targets.map((t) => deltaE(c.rgb, t)))).toBeLessThan(1);
    });
  }

  it('leaves unexplained pixels unchanged', () => {
    const img: RasterImage = {
      width: 1,
      height: 2,
      data: new Uint8ClampedArray([10, 200, 90, 255, 214, 39, 40, 255]),
    };
    const r = recolorRaster(img, [{ source: [214, 39, 40], target: [213, 94, 0] }]);
    expect(Array.from(r.image.data)).toEqual([10, 200, 90, 255, 213, 94, 0, 255]);
    expect(r.unexplained).toBeCloseTo(0.5);
  });
});

describe('lossy (JPEG) input', () => {
  it('ignores compression ringing: finds the 5 tab10 colours, categorical, fix passes', async () => {
    const { analyzeRasterImage, planRasterFix, applyRasterFix } = await import('../src/index.ts');
    const path = new URL('../../../fixtures/png/bar-matplotlib-72dpi.png', import.meta.url).pathname;
    // 4:2:0 chroma subsampling at quality 85, like most JPEG encoders (including browsers).
    const jpg = await sharp(path).jpeg({ quality: 85, chromaSubsampling: '4:2:0' }).toBuffer();
    const { data, info } = await sharp(jpg).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const img = {
      width: info.width,
      height: info.height,
      data: new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength),
    };
    const a = analyzeRasterImage(img, { lossy: true });
    expect(a.classification.kind).toBe('categorical');
    expect(a.extraction.clusters).toHaveLength(5);
    for (const hex of TAB10) {
      expect(Math.min(...a.extraction.clusters.map((c) => deltaE(c.rgb, parseRgb(hex))))).toBeLessThan(3);
    }
    const plan = planRasterFix(a);
    expect(plan.assignment!.after.verdict).toBe('pass');
    // What remains are faint pale ringing pixels next to white (invisible at normal size).
    expect(applyRasterFix(img, a, plan).unexplained).toBeLessThan(0.06);
  });
});
