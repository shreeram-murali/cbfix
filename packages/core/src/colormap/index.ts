/**
 * Detect and remap continuous colormaps in raster figures (PLAN.md §3.7).
 *
 * Detection: for each known source colormap, project chromatic pixel colours onto the colormap's
 * 256-point curve in OKLab and count the pixels within DETECT_TOLERANCE. The best candidate is
 * "detected" if it explains more than ~90 % of chromatic pixels.
 *
 * Remapping: each pixel's position t on the source curve (refined between neighbouring LUT entries)
 * is mapped to the target colormap at t. Diverging sources get a diverging target. Antialiased
 * pixels between the colormap and a neutral (black frame, white background) are rebuilt as the same
 * blend of the target colour and the neutral. Pixels the curve doesn't explain are left unchanged.
 */
import type { RGB, RasterImage, Vec3 } from '../color/types.ts';
import { rgbToOklab, deltaEOK } from '../color/oklab.ts';
import {
  COLORMAPS,
  colormapLut,
  sampleColormap,
  getColormap,
  DEFAULT_DIVERGING_TARGET,
  DEFAULT_SEQUENTIAL_TARGET,
  type ColormapInfo,
} from '../palettes/colormaps.ts';
import { blendFit } from '../extract/raster.ts';
import { VIEWER_NAMES, type CheckOptions } from '../check/index.ts';
import { rgbToLab } from '../color/lab.ts';
import { ciede2000 } from '../color/ciede2000.ts';
import { simulateColor } from '../simulate/index.ts';
import { notice, type Notice } from '../notice.ts';

/** OKLab distance within which a colour counts as lying on a colormap curve. */
export const DETECT_TOLERANCE = 0.03;
export const DETECT_THRESHOLD = 0.9;

const labCache = new Map<string, Float64Array>();
function lutLab(id: string): Float64Array {
  let lab = labCache.get(id);
  if (lab) return lab;
  const lut = colormapLut(id);
  lab = new Float64Array(768);
  for (let i = 0; i < 256; i++) {
    const [L, a, b] = rgbToOklab([lut[i * 3]!, lut[i * 3 + 1]!, lut[i * 3 + 2]!]);
    lab[i * 3] = L;
    lab[i * 3 + 1] = a;
    lab[i * 3 + 2] = b;
  }
  labCache.set(id, lab);
  return lab;
}

/** Position of a colour on a colormap: t ∈ [0, 1] and OKLab distance to the curve. */
export function projectOnColormap(lab: Vec3, id: string): { t: number; distance: number } {
  const L = lutLab(id);
  let best = 0;
  let bestD = Infinity;
  for (let i = 0; i < 256; i++) {
    const d = (lab[0] - L[i * 3]!) ** 2 + (lab[1] - L[i * 3 + 1]!) ** 2 + (lab[2] - L[i * 3 + 2]!) ** 2;
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  // Refine between neighbours by projecting onto the adjacent segments.
  let t = best;
  let dist = Math.sqrt(bestD);
  for (const j of [best - 1, best + 1]) {
    if (j < 0 || j > 255) continue;
    const ax = L[best * 3]!;
    const ay = L[best * 3 + 1]!;
    const az = L[best * 3 + 2]!;
    const dx = L[j * 3]! - ax;
    const dy = L[j * 3 + 1]! - ay;
    const dz = L[j * 3 + 2]! - az;
    const len2 = dx * dx + dy * dy + dz * dz;
    if (len2 === 0) continue;
    const s = Math.min(1, Math.max(0, ((lab[0] - ax) * dx + (lab[1] - ay) * dy + (lab[2] - az) * dz) / len2));
    const d = Math.hypot(lab[0] - (ax + s * dx), lab[1] - (ay + s * dy), lab[2] - (az + s * dz));
    if (d < dist) {
      dist = d;
      t = best + s * (j - best);
    }
  }
  return { t: t / 255, distance: dist };
}

export interface ColourCount {
  rgb: RGB;
  count: number;
}

export interface ColormapCandidate {
  id: string;
  name: string;
  /** Fraction of chromatic pixels within DETECT_TOLERANCE of the curve. */
  explained: number;
  /** Spread of t values used (0–1): a figure using only one end of a map is weak evidence. */
  coverage: number;
}

export interface ColormapDetection {
  best: ColormapCandidate | null;
  candidates: ColormapCandidate[];
  detected: boolean;
}

/**
 * Score every source colormap against a histogram of chromatic colours.
 * Pass the most frequent colours (a few thousand is plenty).
 */
export function detectColormap(
  colours: readonly ColourCount[],
  options: { tolerance?: number; ids?: string[] } = {},
): ColormapDetection {
  const tol = options.tolerance ?? DETECT_TOLERANCE;
  // All known maps, safe ones included, so an already-fixed figure is recognised too.
  const ids = options.ids ?? COLORMAPS.map((m) => m.id);
  const total = colours.reduce((s, c) => s + c.count, 0);
  const labs = colours.map((c) => rgbToOklab(c.rgb));
  const candidates: ColormapCandidate[] = ids.map((id) => {
    let explained = 0;
    const bins = new Uint8Array(20);
    labs.forEach((lab, k) => {
      const { t, distance } = projectOnColormap(lab, id);
      if (distance <= tol) {
        explained += colours[k]!.count;
        bins[Math.min(19, Math.floor(t * 20))] = 1;
      }
    });
    return {
      id,
      name: getColormap(id).name,
      explained: total ? explained / total : 0,
      coverage: bins.reduce((s, b) => s + b, 0) / 20,
    };
  });
  candidates.sort((a, b) => b.explained - a.explained || b.coverage - a.coverage);
  const best = candidates[0] ?? null;
  // Needs to explain most pixels *and* span a good part of the map.
  const detected = !!best && best.explained >= DETECT_THRESHOLD && best.coverage >= 0.3;
  return { best, candidates, detected };
}

/** Default replacement for a source colormap: diverging → Tol sunset, otherwise viridis. */
export function defaultTarget(sourceId: string): string {
  return getColormap(sourceId).kind === 'diverging' ? DEFAULT_DIVERGING_TARGET : DEFAULT_SEQUENTIAL_TARGET;
}

export interface ColormapRecolorOptions {
  /** Colours never changed (background, black, white). */
  keep?: RGB[];
  tolerance?: number;
  /** sRGB tolerance for the colormap–neutral blend test. */
  blendTolerance?: number;
  onProgress?: (fraction: number) => void;
}

export interface ColormapRecolorResult {
  image: RasterImage;
  /** Fraction of opaque pixels that are neither kept neutrals nor explained (left unchanged). */
  unexplained: number;
}

const clamp8 = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : Math.round(v));

/** Map one colour from a source colormap to a target colormap; null if not explained. */
export function remapColour(
  c: RGB,
  sourceId: string,
  targetId: string,
  neutrals: RGB[],
  tol: number,
  blendTol: number,
): RGB | null {
  const { t, distance } = projectOnColormap(rgbToOklab(c), sourceId);
  if (distance <= tol) return sampleColormap(targetId, t).map(clamp8) as RGB;
  // Antialiased edge between the colormap and a neutral: c ≈ w·map(t) + (1−w)·neutral.
  const lut = colormapLut(sourceId);
  let best: { w: number; i: number; n: RGB; residual: number } | null = null;
  for (const n of neutrals) {
    for (let i = 0; i < 256; i += 1) {
      const p: RGB = [lut[i * 3]!, lut[i * 3 + 1]!, lut[i * 3 + 2]!];
      const fit = blendFit(c, p, n);
      if (fit.residual <= blendTol && fit.t > 0.15 && (!best || fit.residual < best.residual)) {
        best = { w: fit.t, i, n, residual: fit.residual };
      }
    }
  }
  if (!best) return null;
  const target = sampleColormap(targetId, best.i / 255);
  return [0, 1, 2].map((k) => clamp8(best.w * target[k]! + (1 - best.w) * best.n[k]!)) as RGB;
}

export function recolorColormap(
  image: RasterImage,
  sourceId: string,
  targetId: string,
  options: ColormapRecolorOptions = {},
): ColormapRecolorResult {
  const tol = options.tolerance ?? DETECT_TOLERANCE;
  const blendTol = options.blendTolerance ?? 7;
  const keep = options.keep ?? [];
  const neutrals: RGB[] = [[0, 0, 0], [255, 255, 255], ...keep];
  const keepLab = neutrals.map((k) => rgbToOklab(k));
  const src = image.data;
  const out = new Uint8ClampedArray(src);
  const cache = new Map<number, number>();
  const KEEP = -1;
  const UNEXPLAINED = -2;
  let unexplained = 0;
  let opaque = 0;
  const total = src.length / 4;
  const progressEvery = Math.max(1, Math.floor(total / 20));
  for (let p = 0, i = 0; p < total; p++, i += 4) {
    if (options.onProgress && p % progressEvery === 0) options.onProgress(p / total);
    if (src[i + 3] === 0) continue;
    opaque++;
    const key = (src[i]! << 16) | (src[i + 1]! << 8) | src[i + 2]!;
    let packed = cache.get(key);
    if (packed === undefined) {
      const c: RGB = [src[i]!, src[i + 1]!, src[i + 2]!];
      const lab = rgbToOklab(c);
      if (keepLab.some((k) => deltaEOK(k, lab) < 0.01)) packed = KEEP;
      else {
        const mapped = remapColour(c, sourceId, targetId, neutrals, tol, blendTol);
        packed = mapped ? (mapped[0] << 16) | (mapped[1] << 8) | mapped[2] : UNEXPLAINED;
      }
      if (cache.size < 1 << 21) cache.set(key, packed);
    }
    if (packed === KEEP) continue;
    if (packed === UNEXPLAINED) {
      unexplained++;
      continue;
    }
    out[i] = packed >> 16;
    out[i + 1] = (packed >> 8) & 255;
    out[i + 2] = packed & 255;
  }
  options.onProgress?.(1);
  return {
    image: { width: image.width, height: image.height, data: out },
    unexplained: opaque ? unexplained / opaque : 0,
  };
}

export interface ColormapFinding {
  code: 'colormap-confusable' | 'colormap-lightness';
  level: 'warn' | 'fail';
  params: Record<string, string | number>;
  message: string;
}

export interface ColormapReport {
  id: string;
  name: string;
  verdict: 'pass' | 'warn' | 'fail';
  findings: ColormapFinding[];
}

const SAMPLES = 33;
const GRADED_VIEWS = ['normal', 'protan', 'deutan', 'tritan'] as const;

/**
 * Check a colour scale for the two problems that matter in continuous data:
 * 1. Far-apart values (|Δt| ≥ 0.25) that look alike to some viewer (ΔE00 < fail threshold) → fail.
 *    This catches red–green diverging maps and hue wheels.
 * 2. Lightness (CIELAB L*) that goes up and down instead of changing steadily (sequential maps) or
 *    steadily on each side of the centre (diverging maps) → warn. Non-monotonic lightness creates
 *    false boundaries and makes the scale unreadable in greyscale (Borland & Taylor 2007,
 *    "Rainbow color map (still) considered harmful"; Crameri et al. 2020, Nat. Commun. 11:5444).
 */
export function checkColormap(id: string, options: CheckOptions = {}): ColormapReport {
  const info = getColormap(id);
  const fail = options.fail ?? 5;
  const severity = options.severity ?? 1;
  const ts = Array.from({ length: SAMPLES }, (_, i) => i / (SAMPLES - 1));
  const rgbs = ts.map((t) => sampleColormap(id, t));
  const findings: ColormapFinding[] = [];

  for (const view of GRADED_VIEWS) {
    const labs = rgbs.map((c) => rgbToLab(simulateColor(c, view, severity)));
    let worst: { d: number; t1: number; t2: number } | null = null;
    for (let i = 0; i < SAMPLES; i++) {
      for (let j = i + 1; j < SAMPLES; j++) {
        const dt = ts[j]! - ts[i]!;
        // Cyclic maps are meant to meet at the ends: measure distance around the circle.
        if ((info.kind === 'cyclic' ? Math.min(dt, 1 - dt) : dt) < 0.25) continue;
        const d = ciede2000(labs[i]!, labs[j]!);
        if (d < fail && (!worst || d < worst.d)) worst = { d, t1: ts[i]!, t2: ts[j]! };
      }
    }
    if (worst) {
      const pct = (t: number) => Math.round(t * 100);
      findings.push({
        code: 'colormap-confusable',
        level: 'fail',
        params: { view, from: pct(worst.t1), to: pct(worst.t2), deltaE: worst.d.toFixed(1) },
        message: `Values at ${pct(worst.t1)}% and ${pct(worst.t2)}% of the scale look alike for ${VIEWER_NAMES[view]} (ΔE ${worst.d.toFixed(1)}).`,
      });
    }
  }

  const L = rgbs.map((c) => rgbToLab(c)[0]);
  const monotonic = (xs: number[]) => {
    const tol = 1.5;
    let up = true;
    let down = true;
    let max = xs[0]!;
    let min = xs[0]!;
    for (const x of xs) {
      if (x < max - tol) up = false;
      if (x > min + tol) down = false;
      max = Math.max(max, x);
      min = Math.min(min, x);
    }
    return up || down;
  };
  const mid = Math.floor(SAMPLES / 2);
  const ok =
    info.kind === 'diverging' ? monotonic(L.slice(0, mid + 1)) && monotonic(L.slice(mid)) : monotonic(L);
  if (!ok && info.kind !== 'cyclic') {
    findings.push({
      code: 'colormap-lightness',
      level: 'warn',
      params: { name: info.name },
      message: `"${info.name}" gets lighter and darker again along the scale, which creates false boundaries and can't be read in greyscale.`,
    });
  }
  const verdict = findings.some((f) => f.level === 'fail') ? 'fail' : findings.length ? 'warn' : 'pass';
  return { id, name: info.name, verdict, findings };
}

/** Explain a detected source colormap and the chosen replacement. */
export function colormapNotices(source: ColormapInfo, targetId: string): Notice[] {
  const target = getColormap(targetId);
  const out: Notice[] = [
    notice(
      'colormap-detected',
      { source: source.name, target: target.name, problem: source.problem ?? '' },
      `Detected the "${source.name}" colour scale (${source.problem ?? 'not colour-blind safe'}); it is replaced by "${target.name}" at the same positions, so the colorbar still reads correctly.`,
    ),
  ];
  if (source.kind === 'cyclic' && target.kind !== 'cyclic') {
    out.push(
      notice(
        'colormap-cyclic',
        { source: source.name },
        `"${source.name}" is cyclic (its ends meet); the replacement is not, so values near both ends now look different.`,
      ),
    );
  }
  return out;
}
