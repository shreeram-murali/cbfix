import { describe, it, expect } from 'vitest';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { rasterizeSvg, encodeRaster, readRaster, derivedPath, writeRaster } from '../src/io.ts';

const fixture = (p: string) => new URL(`../../../fixtures/${p}`, import.meta.url).pathname;

describe('CLI io', () => {
  it('rasterises pt-sized SVG at the requested DPI (no double scaling)', async () => {
    const svg = readFileSync(fixture('svg/line-matplotlib.svg'), 'utf8');
    const img = await rasterizeSvg(svg, 300);
    expect(img.width).toBe(1920); // 460.8 pt = 6.4 in × 300 dpi
    expect(img.height).toBe(1440);
  });

  it('round-trips PNG with DPI and without adding alpha', async () => {
    const { image, meta } = await readRaster(fixture('png/bar-matplotlib-300dpi.png'));
    expect(meta).toMatchObject({ format: 'png', density: 300, hasAlpha: false });
    const out = await encodeRaster(image, meta);
    const md = await sharp(out).metadata();
    expect(md.density).toBe(300);
    expect(md.hasAlpha).toBe(false);
    expect([md.width, md.height]).toEqual([image.width, image.height]);
  });

  it('writes JPEG, TIFF and WebP keeping DPI where the format supports it', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cbfix-'));
    const { image } = await readRaster(fixture('png/heatmap-jet.png'));
    for (const format of ['jpeg', 'tiff', 'webp'] as const) {
      const path = join(dir, `x.${format}`);
      await writeRaster(path, image, { format, density: 150, hasAlpha: false });
      const back = await readRaster(path);
      expect(back.image.width).toBe(image.width);
      if (format !== 'webp') expect(back.meta.density).toBe(150);
    }
  });

  it('derives output names', () => {
    expect(derivedPath('/a/fig.png', '_cbsafe')).toBe('/a/fig_cbsafe.png');
    expect(derivedPath('/a/fig.svg', '_sim', { outdir: '/out', ext: '.png' })).toBe('/out/fig_sim.png');
  });
});
