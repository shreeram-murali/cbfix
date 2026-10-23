/**
 * Decide what kind of raster figure this is (PLAN.md §3.4 step 5): categorical (a few distinct
 * colours), continuous (pixels follow a known colormap curve), photographic (neither), or mixed.
 */
import type { RasterExtraction } from '../extract/raster.ts';
import { notice, type Notice } from '../notice.ts';

export type FigureKind = 'categorical' | 'continuous' | 'photographic' | 'mixed';

export interface Classification {
  kind: FigureKind;
  /** 0–1 */
  confidence: number;
  /** Human-readable reasons, for reports and debugging. */
  reasons: string[];
}

export interface ColormapEvidence {
  /** Fraction of chromatic pixels explained by the best colormap. */
  explained: number;
}

export const CLASSIFY_LIMITS = {
  /** A categorical figure explains at least this fraction of chromatic pixels by clusters + blends. */
  categoricalExplained: 0.9,
  /** …with at most this many significant clusters… */
  maxCategoricalClusters: 12,
  /** …where a cluster is significant if it covers at least this share of chromatic pixels. */
  significantShare: 0.01,
  /** A colormap explaining at least this fraction of chromatic pixels means "continuous". */
  continuousExplained: 0.9,
  /** Below this fraction of chromatic pixels the figure is effectively greyscale. */
  minChromatic: 0.001,
} as const;

export function classifyRaster(ex: RasterExtraction, colormap?: ColormapEvidence | null): Classification {
  const L = CLASSIFY_LIMITS;
  const explained = ex.stats.inClusters + ex.stats.blends;
  const reasons: string[] = [];
  if (ex.stats.chromatic < L.minChromatic) {
    return { kind: 'categorical', confidence: 1, reasons: ['almost no coloured pixels'] };
  }
  const significant = ex.clusters.filter((c) => c.share >= L.significantShare).length;
  const categoricalOk = explained >= L.categoricalExplained && significant <= L.maxCategoricalClusters;
  const cmExplained = colormap?.explained ?? 0;
  reasons.push(
    `${ex.clusters.length} colour clusters explain ${(explained * 100).toFixed(1)}% of coloured pixels`,
  );
  if (colormap) reasons.push(`best colormap explains ${(cmExplained * 100).toFixed(1)}% of coloured pixels`);

  // A smooth gradient can always be cut into clusters + blends, so when a known colour scale explains
  // nearly as much (within 5 points), it is a colour scale.
  if (cmExplained >= L.continuousExplained && cmExplained >= explained - 0.05) {
    return { kind: 'continuous', confidence: cmExplained, reasons };
  }
  if (categoricalOk) return { kind: 'categorical', confidence: explained, reasons };
  if (cmExplained >= 0.5 || (explained >= 0.6 && significant <= L.maxCategoricalClusters)) {
    return { kind: 'mixed', confidence: Math.max(cmExplained, explained), reasons };
  }
  return { kind: 'photographic', confidence: 1 - explained, reasons };
}

/** Things to tell the user about a raster figure, given its classification. */
export function rasterNotices(ex: RasterExtraction, cls: Classification): Notice[] {
  const out: Notice[] = [];
  if (cls.kind === 'photographic') {
    out.push(
      notice(
        'figure-photographic',
        {},
        'This looks like a photo or microscopy image rather than a chart: its colours are not a few distinct ' +
          'series. Replacing colours one-for-one cannot fix it. Try the daltonize or red→magenta (swap-rg) modes, ' +
          'or recolour at the source.',
      ),
    );
  } else if (cls.kind === 'mixed') {
    out.push(
      notice(
        'figure-mixed',
        {},
        'This figure mixes distinct colours with other content (such as an image or a colour scale). Only the ' +
          'distinct colours are changed; check the result carefully.',
      ),
    );
  }
  const percent = ex.stats.unexplained * 100;
  if ((cls.kind === 'categorical' || cls.kind === 'mixed') && percent >= 1) {
    out.push(
      notice(
        'unexplained-pixels',
        { percent: percent.toFixed(1) },
        `${percent.toFixed(1)}% of coloured pixels didn't match any detected colour and are left unchanged.`,
      ),
    );
  }
  return out;
}
