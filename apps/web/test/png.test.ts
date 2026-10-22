import { describe, it, expect } from 'vitest';
import sharp from 'sharp';
import { encodePng, hasTransparency } from '../src/png.ts';

describe('web PNG encoder', () => {
  it('writes RGB with DPI that libpng decodes exactly', async () => {
    const width = 37;
    const height = 23;
    const data = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < width * height; i++)
      data.set([(i * 7) & 255, (i * 13) & 255, (i * 29) & 255, 255], i * 4);
    const png = await encodePng({ width, height, data }, { alpha: false, dpi: 300 });
    const md = await sharp(png).metadata();
    expect(md).toMatchObject({ width, height, channels: 3, hasAlpha: false });
    expect(md.density).toBeCloseTo(300, 0);
    const raw = await sharp(png).raw().toBuffer();
    for (let i = 0; i < width * height; i++) {
      expect([raw[i * 3], raw[i * 3 + 1], raw[i * 3 + 2]]).toEqual([
        data[i * 4],
        data[i * 4 + 1],
        data[i * 4 + 2],
      ]);
    }
  });

  it('keeps straight alpha bit-exact', async () => {
    const data = new Uint8ClampedArray([200, 100, 50, 7, 0, 114, 178, 128, 255, 255, 255, 0, 1, 2, 3, 255]);
    const img = { width: 2, height: 2, data };
    expect(hasTransparency(img)).toBe(true);
    const raw = await sharp(await encodePng(img, { alpha: true }))
      .ensureAlpha()
      .raw()
      .toBuffer();
    expect(Array.from(raw)).toEqual(Array.from(data));
  });
});
