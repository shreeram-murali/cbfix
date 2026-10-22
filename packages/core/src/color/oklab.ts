/**
 * OKLab and OKLCh, by Björn Ottosson (2020), "A perceptual color space for image processing",
 * https://bottosson.github.io/posts/oklab/ . Matrices are the published ones for linear sRGB.
 * Used for clustering and interpolation; for "can people tell these apart" use CIEDE2000.
 */
import type { RGB, Vec3 } from './types.ts';
import { rgbToLinear, linearToRgb } from './srgb.ts';

export function linearToOklab([r, g, b]: Vec3): Vec3 {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

export function oklabToLinear([L, a, b]: Vec3): Vec3 {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

/** sRGB 0–255 → OKLab (L in 0–1). */
export function rgbToOklab(rgb: RGB): Vec3 {
  return linearToOklab(rgbToLinear(rgb));
}

/** OKLab → sRGB 0–255 (clamped to gamut). */
export function oklabToRgb(lab: Vec3): RGB {
  return linearToRgb(oklabToLinear(lab));
}

/** OKLab → OKLCh with hue in degrees [0, 360). */
export function oklabToOklch([L, a, b]: Vec3): Vec3 {
  const C = Math.hypot(a, b);
  let h = (Math.atan2(b, a) * 180) / Math.PI;
  if (h < 0) h += 360;
  return [L, C, h];
}

export function oklchToOklab([L, C, h]: Vec3): Vec3 {
  const rad = (h * Math.PI) / 180;
  return [L, C * Math.cos(rad), C * Math.sin(rad)];
}

export function rgbToOklch(rgb: RGB): Vec3 {
  return oklabToOklch(rgbToOklab(rgb));
}

/** Euclidean distance in OKLab (ΔE_OK). */
export function deltaEOK(a: Vec3, b: Vec3): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}
