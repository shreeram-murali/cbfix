import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import sharp from 'sharp';
import { readPngDpi, writePngDpi, readJpegDpi, writeJpegDpi, crc32 } from '../src/index.ts';
import { latin1 } from '../src/pdf/objects.ts';

const fixture = (p: string) =>
  new Uint8Array(readFileSync(new URL(`../../../fixtures/${p}`, import.meta.url)));

describe('DPI metadata', () => {
  it('computes the standard CRC-32 check value', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
  });

  it('reads and rewrites PNG pHYs, producing a valid PNG', async () => {
    const png = fixture('png/bar-matplotlib-300dpi.png');
    expect(readPngDpi(png)).toBeCloseTo(300, 0);
    expect(readPngDpi(writePngDpi(png, 600))).toBeCloseTo(600, 0);
    // Like a browser canvas: a PNG with no metadata at all (libvips would prefer EXIF over pHYs).
    const bare = new Uint8Array(await sharp(Buffer.from(png)).png().toBuffer());
    const replaced = writePngDpi(writePngDpi(bare, 300), 600);
    const text = latin1(replaced);
    expect(text.split('pHYs').length - 1).toBe(1); // replaced, not duplicated
    const md = await sharp(replaced).metadata(); // libpng validates chunk CRCs
    expect(md.density).toBeCloseTo(600, 0);
    const added = writePngDpi(bare, 150);
    expect((await sharp(added).metadata()).density).toBeCloseTo(150, 0);
  });

  it('reads and rewrites JPEG JFIF density', async () => {
    const jpg = new Uint8Array(
      await sharp(Buffer.from(fixture('png/heatmap-jet.png')))
        .jpeg()
        .toBuffer(),
    );
    const out = writeJpegDpi(jpg, 300);
    expect(readJpegDpi(out)).toBe(300);
    expect((await sharp(out).metadata()).density).toBe(300);
  });
});

describe('JPEG EXIF DPI and lossy detection', () => {
  it('reads DPI from EXIF written by libvips', async () => {
    const { readDpi, isLossyEncoding } = await import('../src/index.ts');
    const png = fixture('png/heatmap-jet.png');
    const jpg = new Uint8Array(
      await sharp(Buffer.from(png)).jpeg().withMetadata({ density: 150 }).toBuffer(),
    );
    expect(readDpi(jpg)).toBeCloseTo(150, 0);
    expect(isLossyEncoding(jpg)).toBe(true);
    expect(isLossyEncoding(png)).toBe(false);
    const lossless = new Uint8Array(await sharp(Buffer.from(png)).webp({ lossless: true }).toBuffer());
    const lossy = new Uint8Array(await sharp(Buffer.from(png)).webp({ quality: 80 }).toBuffer());
    expect(isLossyEncoding(lossless)).toBe(false);
    expect(isLossyEncoding(lossy)).toBe(true);
  });
});
