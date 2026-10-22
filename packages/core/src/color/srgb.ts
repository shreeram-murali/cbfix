/**
 * sRGB transfer functions (IEC 61966-2-1:1999), using the exact piecewise curve rather than a
 * 2.2 gamma approximation.
 */
import type { RGB, Vec3 } from './types.ts';

/** sRGB-encoded channel in 0–1 → linear-light 0–1. */
export function srgbToLinearChannel(c: number): number {
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

/** Linear-light channel in 0–1 → sRGB-encoded 0–1. */
export function linearToSrgbChannel(c: number): number {
  return c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055;
}

/** sRGB 0–255 → linear RGB 0–1. */
export function rgbToLinear(rgb: RGB): Vec3 {
  return [
    srgbToLinearChannel(rgb[0] / 255),
    srgbToLinearChannel(rgb[1] / 255),
    srgbToLinearChannel(rgb[2] / 255),
  ];
}

/** Linear RGB 0–1 → sRGB 0–255, clamped to gamut (not rounded). */
export function linearToRgb(lin: Vec3): RGB {
  const f = (c: number) => 255 * linearToSrgbChannel(Math.min(1, Math.max(0, c)));
  return [f(lin[0]), f(lin[1]), f(lin[2])];
}

/** Lookup table: 8-bit sRGB value → linear 0–1. */
export const SRGB8_TO_LINEAR: Float64Array = (() => {
  const t = new Float64Array(256);
  for (let i = 0; i < 256; i++) t[i] = srgbToLinearChannel(i / 255);
  return t;
})();

const LIN_LUT_SIZE = 16384;
const LINEAR_TO_SRGB8 = (() => {
  const t = new Uint8Array(LIN_LUT_SIZE + 1);
  for (let i = 0; i <= LIN_LUT_SIZE; i++) t[i] = Math.round(255 * linearToSrgbChannel(i / LIN_LUT_SIZE));
  return t;
})();

/** Fast linear 0–1 → 8-bit sRGB via a 16k-entry table (max error ≤ 1 level). Clamps input. */
export function linearToSrgb8(c: number): number {
  if (!(c > 0)) return 0;
  if (c >= 1) return 255;
  return LINEAR_TO_SRGB8[Math.round(c * LIN_LUT_SIZE)]!;
}

/** Relative luminance Y (WCAG 2 / ITU-R BT.709 coefficients) of an sRGB colour. */
export function relativeLuminance(rgb: RGB): number {
  const [r, g, b] = rgbToLinear(rgb);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG 2 contrast ratio between two sRGB colours (1–21). */
export function contrastRatio(a: RGB, b: RGB): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}
