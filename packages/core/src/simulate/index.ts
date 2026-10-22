/**
 * Colour-vision-deficiency simulation.
 * - protan/deutan/tritan: Machado, Oliveira & Fernandes (2009), applied in linear RGB.
 * - grey: relative luminance (ITU-R BT.709 / WCAG coefficients), re-encoded as sRGB grey.
 * Alpha is passed through unchanged.
 */
import type { RGB, RasterImage, Vec3 } from '../color/types.ts';
import { rgbToLinear, linearToRgb, SRGB8_TO_LINEAR, linearToSrgb8 } from '../color/srgb.ts';
import { machadoMatrix, type Matrix3 } from './machado.ts';

export type CvdType = 'protan' | 'deutan' | 'tritan';
export type ViewType = 'normal' | CvdType | 'grey';

export const CVD_TYPES: readonly CvdType[] = ['protan', 'deutan', 'tritan'];
export const ALL_VIEWS: readonly ViewType[] = ['normal', 'protan', 'deutan', 'tritan', 'grey'];

export const VIEW_LABELS: Record<ViewType, string> = {
  normal: 'Typical vision',
  protan: 'Protanopia',
  deutan: 'Deuteranopia',
  tritan: 'Tritanopia',
  grey: 'Greyscale',
};

const GREY: Matrix3 = [0.2126, 0.7152, 0.0722, 0.2126, 0.7152, 0.0722, 0.2126, 0.7152, 0.0722];
const IDENTITY: Matrix3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];

/** The linear-RGB matrix that implements a view. Severity only applies to CVD types. */
export function viewMatrix(view: ViewType, severity = 1): Matrix3 {
  if (view === 'normal') return IDENTITY;
  if (view === 'grey') return GREY;
  return machadoMatrix(view, severity);
}

function applyMatrix(m: Matrix3, [r, g, b]: Vec3): Vec3 {
  return [m[0] * r + m[1] * g + m[2] * b, m[3] * r + m[4] * g + m[5] * b, m[6] * r + m[7] * g + m[8] * b];
}

/** Simulate how a single sRGB colour (0–255) appears in a given view. Result is clamped, unrounded. */
export function simulateColor(rgb: RGB, view: ViewType, severity = 1): RGB {
  if (view === 'normal') return [rgb[0], rgb[1], rgb[2]];
  return linearToRgb(applyMatrix(viewMatrix(view, severity), rgbToLinear(rgb)));
}

/** Simulate a whole RGBA image. Returns a new image; the input is not modified. */
export function simulate(image: RasterImage, view: ViewType, severity = 1): RasterImage {
  const src = image.data;
  const out = new Uint8ClampedArray(src.length);
  if (view === 'normal') {
    out.set(src);
    return { width: image.width, height: image.height, data: out };
  }
  const m = viewMatrix(view, severity);
  // Figures have few unique colours; cache per packed RGB to skip repeated work.
  const cache = new Map<number, number>();
  for (let i = 0; i < src.length; i += 4) {
    const key = (src[i]! << 16) | (src[i + 1]! << 8) | src[i + 2]!;
    let packed = cache.get(key);
    if (packed === undefined) {
      const r = SRGB8_TO_LINEAR[src[i]!]!;
      const g = SRGB8_TO_LINEAR[src[i + 1]!]!;
      const b = SRGB8_TO_LINEAR[src[i + 2]!]!;
      packed =
        (linearToSrgb8(m[0] * r + m[1] * g + m[2] * b) << 16) |
        (linearToSrgb8(m[3] * r + m[4] * g + m[5] * b) << 8) |
        linearToSrgb8(m[6] * r + m[7] * g + m[8] * b);
      if (cache.size < 1 << 20) cache.set(key, packed);
    }
    out[i] = packed >> 16;
    out[i + 1] = (packed >> 8) & 255;
    out[i + 2] = packed & 255;
    out[i + 3] = src[i + 3]!;
  }
  return { width: image.width, height: image.height, data: out };
}
