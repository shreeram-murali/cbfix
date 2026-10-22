/// <reference lib="webworker" />
/** Processing worker: all heavy work runs here so the UI never freezes. */
import {
  simulate,
  extractSvgColors,
  recolorSvg,
  assignColors,
  mappingToRgb,
  isNeutral,
  getPalette,
  snippet,
  SNIPPET_LANGS,
  type RGB,
  type SvgExtraction,
  type RasterImage,
  type Assignment,
} from '@cbfix/core';
import type {
  AnalysisResult,
  FixParams,
  FixResult,
  RequestMap,
  WorkerRequest,
  WorkerResponse,
} from './worker-protocol.ts';

const ctx = self as unknown as DedicatedWorkerGlobalScope;

interface SvgFigure {
  kind: 'svg';
  svgText: string;
  extraction: SvgExtraction;
}
interface RasterFigure {
  kind: 'raster';
  image: RasterImage;
  preview: RasterImage;
}

let figure: SvgFigure | RasterFigure | null = null;
let analysis: AnalysisResult | null = null;

function svgBackground(ex: SvgExtraction): RGB {
  const first = ex.occurrences.find((o) => o.property === 'fill' && o.parsed.kind === 'color');
  if (first && first.parsed.kind === 'color' && isNeutral(first.parsed.rgb)) return first.parsed.rgb;
  return [255, 255, 255];
}

function hexToRgb(hex: string): RGB {
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as RGB;
}

function makeSnippets(assignment: Assignment | null, colormap?: string): FixResult['snippets'] {
  const out: FixResult['snippets'] = {};
  const colors = assignment
    ? assignment.entries.filter((e) => e.reason !== 'preserved').map((e) => e.target.toUpperCase())
    : [];
  const paletteName = assignment ? getPalette(assignment.paletteId).name : undefined;
  if (!colors.length && !colormap) return out;
  for (const { id } of SNIPPET_LANGS) out[id] = snippet(id, { colors, paletteName, colormap });
  return out;
}

function requireFigure() {
  if (!figure) throw new Error('No figure loaded');
  return figure;
}

const handlers: { [K in keyof RequestMap]: (params: RequestMap[K]['params']) => RequestMap[K]['result'] } = {
  setFigure(params) {
    analysis = null;
    if (params.kind === 'svg') {
      figure = { kind: 'svg', svgText: params.svgText, extraction: extractSvgColors(params.svgText) };
    } else {
      figure = { kind: 'raster', image: params.image, preview: params.preview };
    }
    return { ok: true };
  },

  analyze() {
    const fig = requireFigure();
    if (fig.kind === 'svg') {
      const colors = fig.extraction.colors;
      const chromaticTotal = colors.filter((c) => !isNeutral(c.rgb)).reduce((s, c) => s + c.count, 0) || 1;
      analysis = {
        kind: 'svg',
        colors: colors.map((c) => ({
          hex: c.hex,
          weight: c.count,
          share: isNeutral(c.rgb) ? 0 : c.count / chromaticTotal,
          neutral: isNeutral(c.rgb),
          roles: c.roles,
        })),
        background: (() => {
          const [r, g, b] = svgBackground(fig.extraction).map((v) => Math.round(v));
          return `#${[r, g, b].map((v) => v!.toString(16).padStart(2, '0')).join('')}`;
        })(),
        notes: fig.extraction.notes,
      };
      return analysis;
    }
    throw new Error('Raster analysis is not available yet');
  },

  fix(params: FixParams) {
    const fig = requireFigure();
    if (!analysis) throw new Error('Figure not analysed');
    const assignment = assignColors(
      analysis.colors.map((c) => ({ rgb: hexToRgb(c.hex), weight: c.weight })),
      {
        palette: params.palette || undefined,
        strategy: params.strategy,
        overrides: params.overrides,
        preserve: params.preserve,
        background: hexToRgb(analysis.background),
        grey: params.grey,
        severity: params.severity,
      },
    );
    if (fig.kind === 'svg') {
      const { svg } = recolorSvg(fig.svgText, mappingToRgb(assignment.mapping), fig.extraction.occurrences);
      return {
        mode: 'categorical',
        assignment,
        svg,
        notices: assignment.warnings,
        snippets: makeSnippets(assignment),
      };
    }
    throw new Error('Raster fixing is not available yet');
  },

  exportFixed() {
    throw new Error('Raster export is not available yet');
  },

  simulateViews({ image, views, severity }) {
    return { views: views.map((v) => simulate(image, v, severity)) };
  },
};

ctx.onmessage = (ev: MessageEvent<WorkerRequest>) => {
  const req = ev.data;
  try {
    const handler = handlers[req.method] as (p: unknown) => unknown;
    const result = handler(req.params);
    ctx.postMessage({ type: 'result', id: req.id, result } satisfies WorkerResponse, collectBuffers(result));
  } catch (e) {
    ctx.postMessage({
      type: 'error',
      id: req.id,
      message: e instanceof Error ? e.message : String(e),
    } satisfies WorkerResponse);
  }
};

/** Find freshly created image buffers in a result so they can be transferred instead of copied. */
function collectBuffers(
  value: unknown,
  out: Transferable[] = [],
  seen = new Set<ArrayBuffer>(),
): Transferable[] {
  if (value instanceof Uint8ClampedArray || value instanceof Uint8Array) {
    const buf = value.buffer as ArrayBuffer;
    const owned =
      figure?.kind === 'raster' && (buf === figure.image.data.buffer || buf === figure.preview.data.buffer);
    if (!owned && !seen.has(buf) && value.byteOffset === 0 && value.byteLength === buf.byteLength) {
      seen.add(buf);
      out.push(buf);
    }
  } else if (Array.isArray(value)) {
    for (const v of value) collectBuffers(v, out, seen);
  } else if (value && typeof value === 'object') {
    for (const v of Object.values(value)) collectBuffers(v, out, seen);
  }
  return out;
}
