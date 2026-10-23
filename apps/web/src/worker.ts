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
  analyzeRasterImage,
  planRasterFix,
  applyRasterFix,
  notice,
  toHex,
  type RGB,
  type SvgExtraction,
  type RasterImage,
  type Assignment,
  type RasterAnalysis,
  type RasterFixPlan,
  analyzePdf,
  planPdfFix,
  applyPdfFix,
  type PdfAnalysis,
} from '@cbfix/core';
import { browserPdfCodec } from './pdf-codec.ts';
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
  lossy: boolean;
  analysis?: RasterAnalysis;
  /** Plan from the last fix, reused by exportFixed. */
  plan?: RasterFixPlan;
}

let figure: SvgFigure | RasterFigure | null = null;
let pdf: PdfAnalysis | null = null;
let analysis: AnalysisResult | null = null;

function hexToRgb(hex: string): RGB {
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as RGB;
}

function svgBackground(ex: SvgExtraction): RGB {
  const first = ex.occurrences.find((o) => o.property === 'fill' && o.parsed.kind === 'color');
  if (first && first.parsed.kind === 'color' && isNeutral(first.parsed.rgb)) return first.parsed.rgb;
  return [255, 255, 255];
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

const progress = (label: string) => (fraction: number) =>
  ctx.postMessage({ type: 'progress', fraction, label } satisfies WorkerResponse);

type Handler<K extends keyof RequestMap> = (
  params: RequestMap[K]['params'],
) => RequestMap[K]['result'] | Promise<RequestMap[K]['result']>;

const handlers: { [K in keyof RequestMap]: Handler<K> } = {
  async setPdf({ bytes }) {
    figure = null;
    pdf = await analyzePdf(bytes, browserPdfCodec);
    const graphic = [...pdf.colours.values()].filter((c) => !c.textOnly && c.weight > 0);
    const total = graphic.filter((c) => !isNeutral(c.rgb)).reduce((s, c) => s + c.weight, 0) || 1;
    return {
      pages: pdf.pages.length,
      colors: graphic.map((c) => ({
        hex: c.hex,
        weight: c.weight,
        share: isNeutral(c.rgb) ? 0 : c.weight / total,
        neutral: isNeutral(c.rgb),
        roles: [],
      })),
      notes: pdf.notices,
    };
  },

  async fixPdf(params: FixParams) {
    if (!pdf) throw new Error('No PDF loaded');
    const plan = planPdfFix(pdf, {
      palette: params.palette || undefined,
      strategy: params.strategy,
      overrides: params.overrides,
      preserve: params.preserve,
      grey: params.grey,
      severity: params.severity,
      colormap: params.colormap,
    });
    const r = await applyPdfFix(pdf, plan, progress('pdf'));
    const colormaps = [...plan.imagePlans.values()].map((p) => p.colormap?.to).filter(Boolean);
    return {
      bytes: r.bytes,
      scope: plan.scope,
      assignment: plan.assignment,
      pageReports: plan.pageReports,
      verdictBefore: plan.verdictBefore,
      verdictAfter: plan.verdictAfter,
      notices: plan.notices,
      snippets: makeSnippets(plan.assignment, colormaps[0]),
      changedStreams: r.changedStreams,
      changedImages: r.changedImages,
    };
  },

  setFigure(params) {
    analysis = null;
    figure =
      params.kind === 'svg'
        ? { kind: 'svg', svgText: params.svgText, extraction: extractSvgColors(params.svgText) }
        : { kind: 'raster', image: params.image, preview: params.preview, lossy: params.lossy };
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
        background: toHex(svgBackground(fig.extraction)),
        notes: fig.extraction.notes,
      };
      return analysis;
    }
    const a = analyzeRasterImage(fig.image, { lossy: fig.lossy });
    fig.analysis = a;
    const best = a.detection.best;
    analysis = {
      kind: 'raster',
      colors: [
        ...a.extraction.clusters.map((c) => ({
          hex: c.hex,
          weight: c.count,
          share: c.share,
          neutral: false,
          roles: [],
        })),
        ...a.extraction.neutrals.map((n) => ({
          hex: n.hex,
          weight: n.count,
          share: 0,
          neutral: true,
          roles: [],
        })),
      ],
      background: toHex(a.extraction.background),
      notes: a.notices,
      figureKind: a.classification.kind,
      confidence: a.classification.confidence,
      colormap: best ? { id: best.id, name: best.name, explained: best.explained } : null,
    };
    return analysis;
  },

  fix(params: FixParams) {
    const fig = requireFigure();
    if (!analysis) throw new Error('Figure not analysed');
    const assignOptions = {
      palette: params.palette || undefined,
      strategy: params.strategy,
      overrides: params.overrides,
      preserve: params.preserve,
      background: hexToRgb(analysis.background),
      grey: params.grey,
      severity: params.severity,
    };
    if (fig.kind === 'svg') {
      const assignment = assignColors(
        analysis.colors.map((c) => ({ rgb: hexToRgb(c.hex), weight: c.weight })),
        assignOptions,
      );
      const { svg } = recolorSvg(fig.svgText, mappingToRgb(assignment.mapping), fig.extraction.occurrences);
      return {
        mode: 'categorical',
        assignment,
        svg,
        notices: assignment.warnings,
        snippets: makeSnippets(assignment),
      };
    }
    const plan = planRasterFix(fig.analysis!, {
      ...assignOptions,
      mode: params.mode,
      colormap: params.colormap,
    });
    fig.plan = plan;
    const notices = [...plan.notices];
    if (plan.mode === 'none' && params.mode === 'auto' && analysis.figureKind === 'photographic') {
      notices.push(
        notice(
          'not-recoloured',
          {},
          'The figure was not recoloured. Choose a figure type under Options to try anyway.',
        ),
      );
    }
    const r = applyRasterFix(fig.preview, fig.analysis!, plan);
    return {
      mode: plan.mode === 'none' ? 'auto' : plan.mode,
      assignment: plan.assignment,
      preview: r.image,
      unexplained: r.unexplained,
      colormap: plan.colormap
        ? {
            from: plan.colormap.from,
            to: plan.colormap.to,
            before: plan.colormap.before,
            after: plan.colormap.after,
          }
        : null,
      notices,
      snippets: makeSnippets(plan.assignment, plan.colormap?.to),
    };
  },

  exportFixed() {
    const fig = requireFigure();
    if (fig.kind !== 'raster' || !fig.analysis || !fig.plan) throw new Error('No raster figure loaded');
    return { image: applyRasterFix(fig.image, fig.analysis, fig.plan, progress('export')).image };
  },

  simulateViews({ image, views, severity }) {
    return { views: views.map((v) => simulate(image, v, severity)) };
  },
};

ctx.onmessage = async (ev: MessageEvent<WorkerRequest>) => {
  const req = ev.data;
  try {
    const handler = handlers[req.method] as (p: unknown) => unknown;
    const result = await handler(req.params);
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
      (figure?.kind === 'raster' &&
        (buf === figure.image.data.buffer || buf === figure.preview.data.buffer)) ||
      (pdf !== null && buf === pdf.doc.bytes.buffer);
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
