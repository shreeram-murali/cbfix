/**
 * Minimal PNG encoder using the browser's CompressionStream (zlib "deflate"), so the download keeps
 * exactly what the input had: RGB stays RGB, straight alpha is kept bit-exact (canvas encoding
 * premultiplies and rounds), and DPI is written as a pHYs chunk. Rows use the adaptive filter
 * heuristic from the PNG spec (§12.8): pick the filter with the smallest sum of absolute values.
 */
import { crc32, type RasterImage } from '@cbfix/core';

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  dv.setUint32(8 + data.length, crc32(out, 4, 8 + data.length));
  return out;
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

function filterRows(image: RasterImage, channels: 3 | 4): Uint8Array {
  const { width, height, data } = image;
  const stride = width * channels;
  const out = new Uint8Array(height * (stride + 1));
  const row = new Uint8Array(stride);
  const prev = new Uint8Array(stride);
  const candidates = [0, 1, 2, 3, 4].map(() => new Uint8Array(stride));
  for (let y = 0; y < height; y++) {
    for (let x = 0, j = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      row[j++] = data[i]!;
      row[j++] = data[i + 1]!;
      row[j++] = data[i + 2]!;
      if (channels === 4) row[j++] = data[i + 3]!;
    }
    let bestType = 0;
    let bestSum = Infinity;
    for (let type = 0; type < 5; type++) {
      const f = candidates[type]!;
      let sum = 0;
      for (let k = 0; k < stride; k++) {
        const a = k >= channels ? row[k - channels]! : 0;
        const b = prev[k]!;
        const c = k >= channels ? prev[k - channels]! : 0;
        const pred =
          type === 0 ? 0 : type === 1 ? a : type === 2 ? b : type === 3 ? (a + b) >> 1 : paeth(a, b, c);
        const v = (row[k]! - pred) & 255;
        f[k] = v;
        sum += v < 128 ? v : 256 - v;
      }
      if (sum < bestSum) {
        bestSum = sum;
        bestType = type;
      }
    }
    const o = y * (stride + 1);
    out[o] = bestType;
    out.set(candidates[bestType]!, o + 1);
    prev.set(row);
  }
  return out;
}

async function deflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new CompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function encodePng(
  image: RasterImage,
  opts: { alpha: boolean; dpi?: number },
): Promise<Uint8Array> {
  const channels = opts.alpha ? 4 : 3;
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, image.width);
  dv.setUint32(4, image.height);
  ihdr[8] = 8; // bit depth
  ihdr[9] = opts.alpha ? 6 : 2; // RGBA or RGB
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr)];
  if (opts.dpi) {
    const phys = new Uint8Array(9);
    const ppm = Math.round(opts.dpi / 0.0254);
    new DataView(phys.buffer).setUint32(0, ppm);
    new DataView(phys.buffer).setUint32(4, ppm);
    phys[8] = 1;
    parts.push(chunk('pHYs', phys));
  }
  parts.push(chunk('IDAT', await deflate(filterRows(image, channels))), chunk('IEND', new Uint8Array(0)));
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

/** True if any pixel is not fully opaque. */
export function hasTransparency(image: RasterImage): boolean {
  const d = image.data;
  for (let i = 3; i < d.length; i += 4) if (d[i] !== 255) return true;
  return false;
}
