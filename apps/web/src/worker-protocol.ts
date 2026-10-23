/** Messages between the UI thread and the processing worker. */
import type {
  Assignment,
  PdfPageReport,
  ColormapReport,
  Notice,
  RasterImage,
  SnippetLang,
  Strategy,
  ViewType,
  GreyMode,
} from '@cbfix/core';

export interface SourceInfo {
  hex: string;
  /** Occurrences (SVG) or pixel count (raster). */
  weight: number;
  /** Share of the coloured (non-neutral) content, 0–1. */
  share: number;
  neutral: boolean;
  roles: string[];
}

export interface AnalysisResult {
  kind: 'svg' | 'raster';
  colors: SourceInfo[];
  background: string;
  notes: Notice[];
  /** Raster only: what the figure looks like (categorical / continuous / photographic / mixed). */
  figureKind?: 'categorical' | 'continuous' | 'photographic' | 'mixed';
  confidence?: number;
  /** Raster continuous: detected source colormap. */
  colormap?: { id: string; name: string; explained: number } | null;
}

export type FixMode = 'auto' | 'categorical' | 'continuous' | 'daltonize' | 'swap-rg';

export interface FixParams {
  palette?: string;
  strategy: Strategy;
  grey: GreyMode;
  severity: number;
  overrides: Record<string, string>;
  preserve: string[];
  mode: FixMode;
  colormap?: string;
}

export interface FixResult {
  mode: FixMode;
  assignment: Assignment | null;
  /** SVG input: the recoloured SVG text. */
  svg?: string;
  /** Raster input: recoloured preview-size image. */
  preview?: RasterImage;
  /** Raster: fraction of coloured pixels left unchanged. */
  unexplained?: number;
  /** Continuous mode: source → target colormap. */
  colormap?: { from: string; to: string; before: ColormapReport; after: ColormapReport } | null;
  notices: Notice[];
  snippets: Partial<Record<SnippetLang, string>>;
}

export interface PdfAnalysisResult {
  pages: number;
  /** Colours in the paper's figures (text-only colours excluded). */
  colors: SourceInfo[];
  notes: Notice[];
}

export interface PdfFixResult {
  bytes: Uint8Array;
  scope: 'document' | 'page';
  assignment: Assignment | null;
  pageReports: PdfPageReport[];
  verdictBefore: 'pass' | 'warn' | 'fail';
  verdictAfter: 'pass' | 'warn' | 'fail';
  notices: Notice[];
  snippets: Partial<Record<SnippetLang, string>>;
  changedStreams: number;
  changedImages: number;
}

export interface RequestMap {
  /** Load a PDF into the worker and analyse it. */
  setPdf: { params: { bytes: Uint8Array }; result: PdfAnalysisResult };
  /** Plan and apply a fix to the loaded PDF; returns the new file. */
  fixPdf: { params: FixParams; result: PdfFixResult };
  /** Store the figure in the worker. */
  setFigure: {
    params:
      | { kind: 'svg'; svgText: string }
      | { kind: 'raster'; image: RasterImage; preview: RasterImage; lossy: boolean };
    result: { ok: true };
  };
  analyze: { params: Record<string, never>; result: AnalysisResult };
  fix: { params: FixParams; result: FixResult };
  /** Raster: recolour the full-resolution image with the last fix. */
  exportFixed: { params: Record<string, never>; result: { image: RasterImage } };
  /** Simulate every view of an image. */
  simulateViews: {
    params: { image: RasterImage; views: ViewType[]; severity: number };
    result: { views: RasterImage[] };
  };
}

export type Method = keyof RequestMap;

export type WorkerRequest = {
  [K in Method]: { id: number; method: K; params: RequestMap[K]['params'] };
}[Method];

export type WorkerResponse =
  | { type: 'result'; id: number; result: unknown }
  | { type: 'error'; id: number; message: string }
  | { type: 'progress'; fraction: number; label: string };
