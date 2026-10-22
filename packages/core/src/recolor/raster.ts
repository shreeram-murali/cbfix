/**
 * Antialias-aware raster recolouring for categorical figures (PLAN.md §3.7).
 *
 * Each pixel is explained either as one anchor (a cluster or neutral colour) plus a small offset,
 * or as a blend t·A + (1−t)·B of two anchors (an antialiased edge). It is then rebuilt with the
 * *mapped* anchors, the same t and the same residual offset, so edges stay smooth and texture
 * (e.g. JPEG noise) is kept. Pixels no anchor explains within tolerance are left unchanged and
 * counted. Alpha is never modified.
 */
import type { RGB, RasterImage } from '../color/types.ts';
import { blendFit, RASTER_DEFAULTS } from '../extract/raster.ts';
import { isNeutral } from '../assign/index.ts';

export interface RasterAnchor {
  /** Colour as it appears in the source image. */
  source: RGB;
  /** Colour it should become (same as source for neutrals and kept colours). */
  target: RGB;
}

export interface RasterRecolorResult {
  image: RasterImage;
  /**
   * Fraction of coloured (non-neutral) opaque pixels that no anchor explains; they are left unchanged.
   * Unexplained near-neutral pixels (e.g. compression noise on a white background) aren't counted.
   */
  unexplained: number;
  /** Pixels whose colour changed. */
  changed: number;
}

export interface RasterRecolorOptions {
  tolerance?: number;
  /** Called with progress 0–1 for large images. */
  onProgress?: (fraction: number) => void;
}

const clamp8 = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : Math.round(v));

/**
 * Map a single colour. Returns null if it can't be explained by the anchors.
 *
 * Within `tol` the pixel is cleanly explained. Up to `fallbackTol` (default 3 × tol) the best
 * explanation is still used, keeping the larger residual: compression noise pushes edge pixels a
 * little off every exact blend, and leaving them unchanged would leave fringes of the old colours.
 */
export function recolorPixel(
  c: RGB,
  anchors: readonly RasterAnchor[],
  tol: number,
  fallbackTol = 3 * tol,
): RGB | null {
  // Nearest anchors by sRGB distance.
  const dist = anchors.map((a, i) => ({
    i,
    d: Math.hypot(c[0] - a.source[0], c[1] - a.source[1], c[2] - a.source[2]),
  }));
  dist.sort((x, y) => x.d - y.d);
  const nearest = anchors[dist[0]!.i]!;
  const single = (): RGB => [
    clamp8(nearest.target[0] + c[0] - nearest.source[0]),
    clamp8(nearest.target[1] + c[1] - nearest.source[1]),
    clamp8(nearest.target[2] + c[2] - nearest.source[2]),
  ];
  if (dist[0]!.d <= tol) return single();
  // Test all anchor pairs: blend endpoints needn't be near the pixel (a 60 % red-on-white edge pixel
  // is closer to grey and orange than to red). Figures have few anchors and results are cached per
  // colour, so this is cheap; with very many anchors, restrict one end to the nearest few.
  const k = dist.length <= 24 ? dist.length : 6;
  let best: { a: RasterAnchor; b: RasterAnchor; t: number; residual: number } | null = null;
  for (let x = 0; x < k; x++) {
    for (let y = x + 1; y < dist.length; y++) {
      const a = anchors[dist[x]!.i]!;
      const b = anchors[dist[y]!.i]!;
      const fit = blendFit(c, a.source, b.source);
      if (fit.residual <= fallbackTol && (!best || fit.residual < best.residual)) best = { a, b, ...fit };
    }
  }
  // Prefer whichever explanation (one anchor, or a blend of two) leaves the smaller residual.
  if (!best || best.residual > dist[0]!.d) return dist[0]!.d <= fallbackTol ? single() : null;
  const { a, b, t } = best;
  const out: RGB = [0, 0, 0];
  for (let ch = 0; ch < 3; ch++) {
    const src = t * a.source[ch]! + (1 - t) * b.source[ch]!;
    const dst = t * a.target[ch]! + (1 - t) * b.target[ch]!;
    out[ch] = clamp8(dst + c[ch]! - src);
  }
  return out;
}

export function recolorRaster(
  image: RasterImage,
  anchors: readonly RasterAnchor[],
  options: RasterRecolorOptions = {},
): RasterRecolorResult {
  const tol = options.tolerance ?? RASTER_DEFAULTS.blendTolerance;
  const src = image.data;
  const out = new Uint8ClampedArray(src);
  const anyChange = anchors.some(
    (a) => a.source[0] !== a.target[0] || a.source[1] !== a.target[1] || a.source[2] !== a.target[2],
  );
  if (!anyChange || anchors.length === 0)
    return { image: { ...image, data: out }, unexplained: 0, changed: 0 };

  // Cache value: mapped RGB in bits 0–23 plus CHROMATIC in bit 24, or one of the negative markers.
  const UNEXPLAINED_CHROMATIC = -1;
  const UNEXPLAINED_NEUTRAL = -2;
  const CHROMATIC = 1 << 24;
  const cache = new Map<number, number>();
  let unexplained = 0;
  let chromatic = 0;
  let changed = 0;
  const total = src.length / 4;
  const progressEvery = Math.max(1, Math.floor(total / 20));
  for (let p = 0, i = 0; p < total; p++, i += 4) {
    if (options.onProgress && p % progressEvery === 0) options.onProgress(p / total);
    if (src[i + 3] === 0) continue;
    const key = (src[i]! << 16) | (src[i + 1]! << 8) | src[i + 2]!;
    let packed = cache.get(key);
    if (packed === undefined) {
      const c: RGB = [src[i]!, src[i + 1]!, src[i + 2]!];
      const isChromatic = !isNeutral(c);
      const mapped = recolorPixel(c, anchors, tol);
      packed = mapped
        ? (mapped[0] << 16) | (mapped[1] << 8) | mapped[2] | (isChromatic ? CHROMATIC : 0)
        : isChromatic
          ? UNEXPLAINED_CHROMATIC
          : UNEXPLAINED_NEUTRAL;
      if (cache.size < 1 << 21) cache.set(key, packed);
    }
    if (packed === UNEXPLAINED_NEUTRAL) continue;
    chromatic++;
    if (packed === UNEXPLAINED_CHROMATIC) {
      unexplained++;
      continue;
    }
    if (!(packed & CHROMATIC)) chromatic--;
    packed &= 0xffffff;
    if (packed !== key) {
      out[i] = packed >> 16;
      out[i + 1] = (packed >> 8) & 255;
      out[i + 2] = packed & 255;
      changed++;
    }
  }
  options.onProgress?.(1);
  return {
    image: { width: image.width, height: image.height, data: out },
    unexplained: chromatic ? unexplained / chromatic : 0,
    changed,
  };
}

/**
 * Anchors for recolouring: every chromatic cluster (mapped if the mapping has it), every neutral
 * anchor, the background, black and white (all kept). Mapping keys and values are "#rrggbb".
 */
export function anchorsFromMapping(
  extraction: { clusters: { rgb: RGB; hex: string }[]; neutrals: { rgb: RGB }[]; background: RGB },
  mapping: Record<string, string>,
): RasterAnchor[] {
  const hexToRgb = (hex: string): RGB => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as RGB;
  const anchors: RasterAnchor[] = extraction.clusters.map((c) => ({
    source: c.rgb,
    target: mapping[c.hex] ? hexToRgb(mapping[c.hex]!) : c.rgb,
  }));
  const keep = [
    extraction.background,
    [0, 0, 0] as RGB,
    [255, 255, 255] as RGB,
    ...extraction.neutrals.map((n) => n.rgb),
  ];
  for (const k of keep) {
    if (!anchors.some((a) => a.source[0] === k[0] && a.source[1] === k[1] && a.source[2] === k[2])) {
      anchors.push({ source: k, target: k });
    }
  }
  return anchors;
}
