/**
 * The raster pipeline shared by the CLI and the web app: analyse → plan → apply.
 * Keeps the mode logic (auto / categorical / continuous / daltonize / swap-rg) in one place.
 */
import type { RasterImage } from '../color/types.ts';
import { extractRasterColors, type RasterExtraction, type RasterExtractOptions } from '../extract/raster.ts';
import { classifyRaster, rasterNotices, type Classification } from '../classify/index.ts';
import {
  detectColormap,
  defaultTarget,
  recolorColormap,
  checkColormap,
  colormapNotices,
  type ColormapDetection,
  type ColormapReport,
} from '../colormap/index.ts';
import { getColormap } from '../palettes/colormaps.ts';
import { assignColors, isNeutral, type AssignOptions, type Assignment } from '../assign/index.ts';
import { recolorRaster, anchorsFromMapping } from '../recolor/raster.ts';
import { daltonize, swapRedToMagenta, photoNotices } from '../photo/index.ts';
import { notice, type Notice } from '../notice.ts';

export type RasterMode = 'auto' | 'categorical' | 'continuous' | 'daltonize' | 'swap-rg';
export type AppliedMode = Exclude<RasterMode, 'auto'> | 'none';

export interface RasterAnalysis {
  extraction: RasterExtraction;
  detection: ColormapDetection;
  classification: Classification;
  notices: Notice[];
}

export function analyzeRasterImage(image: RasterImage, options: RasterExtractOptions = {}): RasterAnalysis {
  const extraction = extractRasterColors(image, options);
  const detection = detectColormap(extraction.topChromatic);
  const classification = classifyRaster(
    extraction,
    detection.best && detection.best.coverage >= 0.3 ? detection.best : null,
  );
  const notices = rasterNotices(extraction, classification);
  const best = detection.best;
  if (classification.kind !== 'continuous' && best && best.explained >= 0.5 && best.coverage >= 0.3) {
    notices.push(
      notice(
        'colormap-unknown',
        { best: best.name, percent: Math.round(best.explained * 100) },
        `Parts of this figure look like a colour scale, but it doesn't closely match a known one (nearest: "${best.name}", ` +
          `${Math.round(best.explained * 100)}% of coloured pixels). Choose the colour-scale mode to remap it as "${best.name}" anyway.`,
      ),
    );
  }
  return { extraction, detection, classification, notices };
}

export interface RasterFixOptions extends AssignOptions {
  mode?: RasterMode;
  /** Target colormap for continuous mode (default: viridis, or Tol sunset for diverging maps). */
  colormap?: string;
}

export interface RasterFixPlan {
  mode: AppliedMode;
  assignment: Assignment | null;
  colormap: { from: string; to: string; before: ColormapReport; after: ColormapReport } | null;
  notices: Notice[];
}

/** Sources for categorical assignment: chromatic clusters plus neutral anchors (kept by default). */
export function rasterSources(ex: RasterExtraction) {
  return [...ex.clusters, ...ex.neutrals].map((c) => ({ rgb: c.rgb, weight: c.count }));
}

export function planRasterFix(analysis: RasterAnalysis, options: RasterFixOptions = {}): RasterFixPlan {
  const { classification: cls, detection, extraction } = analysis;
  const requested = options.mode ?? 'auto';
  const notices: Notice[] = [];
  let mode: AppliedMode;
  if (requested === 'auto') {
    mode = cls.kind === 'continuous' ? 'continuous' : cls.kind === 'photographic' ? 'none' : 'categorical';
  } else {
    mode = requested;
  }

  if (mode === 'continuous') {
    const best = detection.best;
    if (!best || best.explained < 0.3) {
      notices.push(
        notice(
          'colormap-not-found',
          {},
          "No known colour scale was found in this figure, so it wasn't recoloured. Supported: jet, rainbow, turbo, hsv, RdYlGn, Spectral, RdBu.",
        ),
      );
      return { mode: 'none', assignment: null, colormap: null, notices };
    }
    if (!detection.detected) {
      notices.push(
        notice(
          'colormap-weak-match',
          { name: best.name, percent: Math.round(best.explained * 100) },
          `The colour scale only partly matches "${best.name}" (${Math.round(best.explained * 100)}% of coloured pixels); pixels that don't match are left unchanged.`,
        ),
      );
    }
    const before = checkColormap(best.id);
    if (requested === 'auto' && !options.colormap && before.verdict === 'pass') {
      notices.push(
        notice(
          'colormap-already-safe',
          { name: best.name },
          `This figure uses "${best.name}", which is already readable with colour-vision deficiency, so it was left as it is. Choose a replacement colour scale to change it anyway.`,
        ),
      );
      return { mode: 'none', assignment: null, colormap: null, notices };
    }
    const to = options.colormap ?? defaultTarget(best.id);
    getColormap(to); // validate
    notices.push(...colormapNotices(getColormap(best.id), to));
    return {
      mode,
      assignment: null,
      colormap: { from: best.id, to, before, after: checkColormap(to) },
      notices,
    };
  }

  if (mode === 'daltonize' || mode === 'swap-rg') {
    return { mode, assignment: null, colormap: null, notices: photoNotices(mode) };
  }

  if (mode === 'none') return { mode, assignment: null, colormap: null, notices };

  const assignment = assignColors(rasterSources(extraction), {
    ...options,
    background: options.background === undefined ? extraction.background : options.background,
  });
  notices.push(...assignment.warnings);
  return { mode, assignment, colormap: null, notices };
}

export function applyRasterFix(
  image: RasterImage,
  analysis: RasterAnalysis,
  plan: RasterFixPlan,
  onProgress?: (fraction: number) => void,
): { image: RasterImage; unexplained: number } {
  switch (plan.mode) {
    case 'categorical':
      return recolorRaster(image, anchorsFromMapping(analysis.extraction, plan.assignment!.mapping), {
        onProgress,
      });
    case 'continuous':
      return recolorColormap(image, plan.colormap!.from, plan.colormap!.to, {
        // Protect the background only if it is neutral: a heatmap filling the whole image has a data
        // colour at its border, and keeping that colour would leave contour lines of the old scale.
        keep: isNeutral(analysis.extraction.background) ? [analysis.extraction.background] : [],
        onProgress,
      });
    case 'daltonize':
      return { image: daltonize(image, 'deutan', onProgress), unexplained: 0 };
    case 'swap-rg':
      return { image: swapRedToMagenta(image, onProgress), unexplained: 0 };
    case 'none':
      return { image: { ...image, data: new Uint8ClampedArray(image.data) }, unexplained: 0 };
  }
}
