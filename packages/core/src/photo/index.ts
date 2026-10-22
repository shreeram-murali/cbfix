/**
 * Transformations for photographs and microscopy images, where colours can't be swapped one-for-one.
 *
 * daltonize: error-redistribution method of O. Fidaner, P. Lin & N. Ozguven (2005), "Analysis of
 *   Color Blindness" (Stanford EE368 project), as popularised by daltonize.org. The information a
 *   dichromat loses (original − simulated) is shifted into channels they can see:
 *     Δ = [[0,0,0],[0.7,1,0],[0.7,0,1]] · (c − sim(c)),   out = c + Δ.
 *   As in the original, this works on gamma-encoded RGB; the simulation step uses Machado et al.
 *   (2009). It targets one deficiency (default deutan, which also helps protan) — it is not a
 *   "works for everyone" fix and it changes how the image looks to everyone.
 *
 * swap-rg: for red/green fluorescence overlays, show the red channel as magenta (red + blue):
 *   out = (R, G, max(B, R)). Green stays green; overlap (yellow) becomes white. This is the usual
 *   advice for microscopy figures (e.g. Wong 2011, "Color blindness", Nat. Methods 8:441).
 */
import type { RGB, RasterImage } from '../color/types.ts';
import { simulateColor, type CvdType } from '../simulate/index.ts';
import { notice, type Notice } from '../notice.ts';

const clamp8 = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : Math.round(v));

export function daltonizeColor(c: RGB, type: CvdType = 'deutan'): RGB {
  const s = simulateColor(c, type);
  const e0 = c[0] - s[0];
  const e1 = c[1] - s[1];
  const e2 = c[2] - s[2];
  return [clamp8(c[0]), clamp8(c[1] + 0.7 * e0 + e1), clamp8(c[2] + 0.7 * e0 + e2)];
}

export function swapRgColor(c: RGB): RGB {
  return [c[0], c[1], Math.max(c[2], c[0])];
}

function mapPixels(image: RasterImage, fn: (c: RGB) => RGB, onProgress?: (f: number) => void): RasterImage {
  const src = image.data;
  const out = new Uint8ClampedArray(src);
  const cache = new Map<number, number>();
  const total = src.length / 4;
  const every = Math.max(1, Math.floor(total / 20));
  for (let p = 0, i = 0; p < total; p++, i += 4) {
    if (onProgress && p % every === 0) onProgress(p / total);
    const key = (src[i]! << 16) | (src[i + 1]! << 8) | src[i + 2]!;
    let packed = cache.get(key);
    if (packed === undefined) {
      const [r, g, b] = fn([src[i]!, src[i + 1]!, src[i + 2]!]);
      packed = (r << 16) | (g << 8) | b;
      if (cache.size < 1 << 21) cache.set(key, packed);
    }
    out[i] = packed >> 16;
    out[i + 1] = (packed >> 8) & 255;
    out[i + 2] = packed & 255;
  }
  onProgress?.(1);
  return { width: image.width, height: image.height, data: out };
}

export function daltonize(
  image: RasterImage,
  type: CvdType = 'deutan',
  onProgress?: (f: number) => void,
): RasterImage {
  return mapPixels(image, (c) => daltonizeColor(c, type), onProgress);
}

export function swapRedToMagenta(image: RasterImage, onProgress?: (f: number) => void): RasterImage {
  return mapPixels(image, swapRgColor, onProgress);
}

export function photoNotices(mode: 'daltonize' | 'swap-rg'): Notice[] {
  return mode === 'daltonize'
    ? [
        notice(
          'daltonize-limits',
          {},
          'Daltonizing shifts colour differences that deuteranopes miss into ones they can see. It changes the image for everyone, ' +
            'helps protanopes less and tritanopes not at all, and is not a substitute for choosing colours at the source.',
        ),
      ]
    : [
        notice(
          'swap-rg-limits',
          {},
          'Red was shown as magenta (red + blue): green stays green and overlap turns white, which works for most colour-blind ' +
            'readers. Only use this for red/green channel overlays; it will change any genuine blue or magenta content. ' +
            'Say so in the figure legend.',
        ),
      ];
}
