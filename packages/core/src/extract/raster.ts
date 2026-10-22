/**
 * Find the distinct colours of a raster figure (PLAN.md §3.4).
 *
 * 1. Sample at most ~500k pixels (regular stride); ignore transparent pixels.
 * 2. Count exact colours. Split neutral colours (OKLCh chroma < NEUTRAL_CHROMA: background,
 *    axes, text) from chromatic ones.
 * 3. Seed clusters from the most frequent chromatic colours (density-ordered seeding), merging any
 *    colour within MERGE_DISTANCE (OKLab) of an existing centre. A colour lying on the straight
 *    sRGB segment between two anchors (cluster centres or neutrals) is an antialiasing *blend*,
 *    not a new colour: renderers blend edges linearly in 8-bit sRGB, so blends are tested in sRGB.
 * 4. Assign every colour to a cluster, a blend, or "unexplained". A cluster's colour is its seed,
 *    the most frequent exact colour (the mode); a mean would be pulled towards edge pixels.
 *    Drop clusters below a minimum share. (Neutral anchors do use a weighted mean.)
 *
 * Note: PLAN.md suggests k-means++ initialisation. Density-ordered seeding was used instead because
 * antialiased figures have thousands of rare edge colours that k-means++ (which favours far-apart
 * points) tends to pick as seeds; the merge and minimum-share rules are as planned.
 */
import type { RGB, RasterImage, Vec3 } from '../color/types.ts';
import { rgbToOklab, deltaEOK } from '../color/oklab.ts';
import { toHex } from '../color/parse.ts';
import { NEUTRAL_CHROMA } from '../assign/index.ts';

export interface RasterCluster {
  rgb: RGB;
  hex: string;
  /** Sampled pixels belonging to this colour (pure, not counting blends). */
  count: number;
  /** Share of chromatic sampled pixels. */
  share: number;
}

export interface RasterExtractOptions {
  maxSamples?: number;
  neutralChroma?: number;
  /** OKLab distance under which colours belong to the same cluster. */
  mergeDistance?: number;
  /** sRGB (0–255) distance tolerance for the blend test. */
  blendTolerance?: number;
  /** Clusters smaller than this share of chromatic pixels are dropped. */
  minShare?: number;
  /**
   * The image went through lossy compression (JPEG, lossy WebP): use looser tolerances so
   * compression noise and ringing around edges aren't mistaken for extra colours.
   */
  lossy?: boolean;
}

export interface RasterExtraction {
  width: number;
  height: number;
  sampled: number;
  /** Chromatic clusters, largest first. */
  clusters: RasterCluster[];
  /** Tolerances used; recolouring should use the same ones. */
  params: { mergeDistance: number; blendTolerance: number };
  /** Neutral anchors (background, black, greys), largest first. */
  neutrals: RasterCluster[];
  background: RGB;
  /** The most frequent chromatic colours with sampled counts (for colormap detection). */
  topChromatic: { rgb: RGB; count: number }[];
  /** Fractions of sampled opaque pixels. */
  stats: {
    neutral: number;
    chromatic: number;
    /** Of chromatic pixels: */
    inClusters: number;
    blends: number;
    unexplained: number;
    uniqueChromaticColours: number;
  };
}

export const RASTER_DEFAULTS = {
  maxSamples: 500_000,
  mergeDistance: 0.035,
  blendTolerance: 7,
  minShare: 0.005,
  lossyMergeDistance: 0.055,
  lossyBlendTolerance: 14,
} as const;

interface ColourStat {
  key: number;
  rgb: RGB;
  lab: Vec3;
  count: number;
}

const unpack = (k: number): RGB => [k >> 16, (k >> 8) & 255, k & 255];

/** Distance from c to the sRGB segment a–b and the blend weight t of a (c ≈ t·a + (1−t)·b). */
export function blendFit(c: RGB, a: RGB, b: RGB): { t: number; residual: number } {
  const d0 = a[0] - b[0];
  const d1 = a[1] - b[1];
  const d2 = a[2] - b[2];
  const len2 = d0 * d0 + d1 * d1 + d2 * d2;
  if (len2 === 0) return { t: 0, residual: Math.hypot(c[0] - b[0], c[1] - b[1], c[2] - b[2]) };
  let t = ((c[0] - b[0]) * d0 + (c[1] - b[1]) * d1 + (c[2] - b[2]) * d2) / len2;
  t = Math.min(1, Math.max(0, t));
  const r = Math.hypot(c[0] - (b[0] + t * d0), c[1] - (b[1] + t * d1), c[2] - (b[2] + t * d2));
  return { t, residual: r };
}

function isBlend(c: RGB, anchors: RGB[], tol: number): boolean {
  for (let i = 0; i < anchors.length; i++) {
    for (let j = i + 1; j < anchors.length; j++) {
      const { t, residual } = blendFit(c, anchors[i]!, anchors[j]!);
      if (residual <= tol && t > 0.02 && t < 0.98) return true;
    }
  }
  return false;
}

/** Most common opaque colour along the image border (usually the figure background). */
export function borderBackground(image: RasterImage): RGB {
  const { width: w, height: h, data } = image;
  const counts = new Map<number, number>();
  const add = (x: number, y: number) => {
    const i = (y * w + x) * 4;
    if (data[i + 3]! < 128) return;
    const k = (data[i]! << 16) | (data[i + 1]! << 8) | data[i + 2]!;
    counts.set(k, (counts.get(k) ?? 0) + 1);
  };
  const step = Math.max(1, Math.floor(Math.max(w, h) / 2000));
  for (let x = 0; x < w; x += step) {
    add(x, 0);
    add(x, h - 1);
  }
  for (let y = 0; y < h; y += step) {
    add(0, y);
    add(w - 1, y);
  }
  let best = 0xffffff;
  let bestCount = -1;
  for (const [k, c] of counts) {
    if (c > bestCount) {
      best = k;
      bestCount = c;
    }
  }
  return unpack(best);
}

function greedyClusters(
  colours: ColourStat[],
  mergeDistance: number,
): { centre: ColourStat; members: ColourStat[] }[] {
  const clusters: { centre: ColourStat; members: ColourStat[] }[] = [];
  for (const c of colours) {
    let target: (typeof clusters)[number] | undefined;
    let best = mergeDistance;
    for (const cl of clusters) {
      const d = deltaEOK(cl.centre.lab, c.lab);
      if (d < best) {
        best = d;
        target = cl;
      }
    }
    if (target) target.members.push(c);
    else clusters.push({ centre: c, members: [c] });
  }
  return clusters;
}

function weightedMean(members: ColourStat[]): RGB {
  let r = 0;
  let g = 0;
  let b = 0;
  let n = 0;
  for (const m of members) {
    r += m.rgb[0] * m.count;
    g += m.rgb[1] * m.count;
    b += m.rgb[2] * m.count;
    n += m.count;
  }
  return [Math.round(r / n), Math.round(g / n), Math.round(b / n)];
}

/**
 * Lossy compression leaves small "ringing" clusters next to the real colours. Real series colours
 * cover comparable areas, so cut at the largest drop in share (≥ 3×) if everything below it adds up
 * to ≤ 15 % of coloured pixels. Clusters must be sorted by count, largest first.
 */
export function dropCompressionArtefacts(clusters: RasterCluster[]): RasterCluster[] {
  let cut = -1;
  let bestRatio = 3;
  for (let i = 0; i + 1 < clusters.length; i++) {
    const ratio = clusters[i]!.share / clusters[i + 1]!.share;
    const below = clusters.slice(i + 1).reduce((sum, c) => sum + c.share, 0);
    if (ratio >= bestRatio && below <= 0.15) {
      bestRatio = ratio;
      cut = i + 1;
    }
  }
  return cut > 0 ? clusters.slice(0, cut) : clusters;
}

export function extractRasterColors(
  image: RasterImage,
  options: RasterExtractOptions = {},
): RasterExtraction {
  const maxSamples = options.maxSamples ?? RASTER_DEFAULTS.maxSamples;
  const neutralChroma = options.neutralChroma ?? NEUTRAL_CHROMA;
  const mergeDistance =
    options.mergeDistance ??
    (options.lossy ? RASTER_DEFAULTS.lossyMergeDistance : RASTER_DEFAULTS.mergeDistance);
  const tol =
    options.blendTolerance ??
    (options.lossy ? RASTER_DEFAULTS.lossyBlendTolerance : RASTER_DEFAULTS.blendTolerance);
  const minShare = options.minShare ?? RASTER_DEFAULTS.minShare;
  const { width, height, data } = image;

  // 1. Sample and count exact colours.
  const stride = Math.max(1, Math.ceil(Math.sqrt((width * height) / maxSamples)));
  const counts = new Map<number, number>();
  let sampled = 0;
  for (let y = 0; y < height; y += stride) {
    for (let x = 0; x < width; x += stride) {
      const i = (y * width + x) * 4;
      if (data[i + 3]! < 128) continue;
      const k = (data[i]! << 16) | (data[i + 1]! << 8) | data[i + 2]!;
      counts.set(k, (counts.get(k) ?? 0) + 1);
      sampled++;
    }
  }

  // 2. Split neutral and chromatic colours.
  const neutralColours: ColourStat[] = [];
  const chromaticColours: ColourStat[] = [];
  for (const [key, count] of counts) {
    const rgb = unpack(key);
    const lab = rgbToOklab(rgb);
    const stat = { key, rgb, lab, count };
    if (Math.hypot(lab[1], lab[2]) < neutralChroma) neutralColours.push(stat);
    else chromaticColours.push(stat);
  }
  neutralColours.sort((a, b) => b.count - a.count);
  chromaticColours.sort((a, b) => b.count - a.count);
  const neutralTotal = neutralColours.reduce((s, c) => s + c.count, 0);
  const chromaticTotal = sampled - neutralTotal;

  // Neutral anchors: greedy clusters of neutral colours with a meaningful share, plus black/white.
  const background = borderBackground(image);
  const neutralGroups = greedyClusters(neutralColours, 0.04)
    .map((g) => ({ rgb: weightedMean(g.members), count: g.members.reduce((s, m) => s + m.count, 0) }))
    .filter((g) => g.count >= Math.max(4, 0.002 * sampled));
  const neutralAnchors: RGB[] = [background, [0, 0, 0], [255, 255, 255], ...neutralGroups.map((g) => g.rgb)];

  // 3. Seed chromatic clusters in order of frequency.
  const minSeedCount = Math.max(3, chromaticTotal * minShare * 0.5);
  const seeds: ColourStat[] = [];
  for (const c of chromaticColours) {
    if (c.count < minSeedCount) break;
    if (seeds.some((s) => deltaEOK(s.lab, c.lab) < mergeDistance)) continue;
    if (isBlend(c.rgb, [...seeds.map((s) => s.rgb), ...neutralAnchors], tol)) continue;
    seeds.push(c);
    if (seeds.length > 64) break; // clearly not a categorical figure
  }

  // 4. Assign every chromatic colour.
  const members: ColourStat[][] = seeds.map(() => []);
  let blends = 0;
  let unexplained = 0;
  const anchorsForBlend = [...seeds.map((s) => s.rgb), ...neutralAnchors];
  for (const c of chromaticColours) {
    let best = -1;
    let bestD = mergeDistance;
    for (let s = 0; s < seeds.length; s++) {
      const d = deltaEOK(seeds[s]!.lab, c.lab);
      if (d < bestD) {
        bestD = d;
        best = s;
      }
    }
    if (best >= 0) members[best]!.push(c);
    else if (isBlend(c.rgb, anchorsForBlend, tol)) blends += c.count;
    else unexplained += c.count;
  }

  let clusters: RasterCluster[] = seeds.map((seed, s) => {
    const rgb = seed.rgb;
    const count = members[s]!.reduce((acc, m) => acc + m.count, 0);
    return { rgb, hex: toHex(rgb), count, share: chromaticTotal ? count / chromaticTotal : 0 };
  });
  const dropped = clusters.filter((c) => c.share < minShare);
  unexplained += dropped.reduce((s, c) => s + c.count, 0);
  clusters = clusters.filter((c) => c.share >= minShare).sort((a, b) => b.count - a.count);
  if (options.lossy) {
    const kept = dropCompressionArtefacts(clusters);
    // Ringing pixels are compression noise around edges: count them with the blends.
    blends += clusters.slice(kept.length).reduce((s, c) => s + c.count, 0);
    clusters = kept;
  }
  const inClusters = clusters.reduce((s, c) => s + c.count, 0);

  const neutrals: RasterCluster[] = neutralGroups
    .map((g) => ({ rgb: g.rgb, hex: toHex(g.rgb), count: g.count, share: sampled ? g.count / sampled : 0 }))
    .sort((a, b) => b.count - a.count);

  return {
    width,
    height,
    sampled,
    clusters,
    params: { mergeDistance, blendTolerance: tol },
    neutrals,
    background,
    topChromatic: chromaticColours.slice(0, 4000).map((c) => ({ rgb: c.rgb, count: c.count })),
    stats: {
      neutral: sampled ? neutralTotal / sampled : 0,
      chromatic: sampled ? chromaticTotal / sampled : 0,
      inClusters: chromaticTotal ? inClusters / chromaticTotal : 0,
      blends: chromaticTotal ? blends / chromaticTotal : 0,
      unexplained: chromaticTotal ? unexplained / chromaticTotal : 0,
      uniqueChromaticColours: chromaticColours.length,
    },
  };
}
