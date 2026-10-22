/**
 * sRGB ↔ CIE XYZ ↔ CIELAB (D65 reference white).
 * Matrices from IEC 61966-2-1 as tabulated by Bruce Lindbloom (http://www.brucelindbloom.com).
 */
import type { RGB, Vec3 } from './types.ts';
import { rgbToLinear, linearToRgb } from './srgb.ts';

/** D65 reference white, Y normalised to 1. */
export const D65: Vec3 = [0.95047, 1.0, 1.08883];

export function linearToXyz([r, g, b]: Vec3): Vec3 {
  return [
    0.4124564 * r + 0.3575761 * g + 0.1804375 * b,
    0.2126729 * r + 0.7151522 * g + 0.072175 * b,
    0.0193339 * r + 0.119192 * g + 0.9503041 * b,
  ];
}

export function xyzToLinear([x, y, z]: Vec3): Vec3 {
  return [
    3.2404542 * x - 1.5371385 * y - 0.4985314 * z,
    -0.969266 * x + 1.8760108 * y + 0.041556 * z,
    0.0556434 * x - 0.2040259 * y + 1.0572252 * z,
  ];
}

const EPS = 216 / 24389; // (6/29)^3
const KAPPA = 24389 / 27;

function f(t: number): number {
  return t > EPS ? Math.cbrt(t) : (KAPPA * t + 16) / 116;
}

function fInv(t: number): number {
  const t3 = t * t * t;
  return t3 > EPS ? t3 : (116 * t - 16) / KAPPA;
}

export function xyzToLab([x, y, z]: Vec3): Vec3 {
  const fx = f(x / D65[0]);
  const fy = f(y / D65[1]);
  const fz = f(z / D65[2]);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

export function labToXyz([L, a, b]: Vec3): Vec3 {
  const fy = (L + 16) / 116;
  const fx = fy + a / 500;
  const fz = fy - b / 200;
  return [D65[0] * fInv(fx), D65[1] * fInv(fy), D65[2] * fInv(fz)];
}

/** sRGB 0–255 → CIELAB (D65). */
export function rgbToLab(rgb: RGB): Vec3 {
  return xyzToLab(linearToXyz(rgbToLinear(rgb)));
}

/** CIELAB (D65) → sRGB 0–255, clamped to gamut. */
export function labToRgb(lab: Vec3): RGB {
  return linearToRgb(xyzToLinear(labToXyz(lab)));
}
