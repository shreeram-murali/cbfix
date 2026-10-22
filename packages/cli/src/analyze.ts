/** Shared analysis for check/fix: load a figure and find its colours. */
import { readFile } from 'node:fs/promises';
import {
  extractSvgColors,
  isNeutral,
  parseRgb,
  type RGB,
  type SourceColor,
  type SvgExtraction,
  type Notice,
} from '@cbfix/core';
import { inputKind, type LoadedRaster } from './io.ts';

export interface SvgAnalysis {
  kind: 'svg';
  path: string;
  svg: string;
  extraction: SvgExtraction;
  sources: (SourceColor & { hex: string })[];
  background: RGB;
  notes: Notice[];
}

export interface RasterAnalysis {
  kind: 'raster';
  path: string;
  raster: LoadedRaster;
  sources: (SourceColor & { hex: string })[];
  background: RGB;
  notes: Notice[];
}

export type Analysis = SvgAnalysis | RasterAnalysis;

/**
 * Background of an SVG: the first fill in the document if it is neutral (matplotlib's figure patch,
 * svglite's full-size rect), otherwise white.
 */
export function svgBackground(extraction: SvgExtraction): RGB {
  const firstFill = extraction.occurrences.find((o) => o.property === 'fill' && o.parsed.kind === 'color');
  if (firstFill && firstFill.parsed.kind === 'color' && isNeutral(firstFill.parsed.rgb)) {
    return firstFill.parsed.rgb;
  }
  return [255, 255, 255];
}

export function resolveBackground(option: string | undefined, detected: RGB): RGB {
  if (!option || option === 'auto') return detected;
  return parseRgb(option);
}

export async function analyzeSvg(path: string): Promise<SvgAnalysis> {
  const svg = await readFile(path, 'utf8');
  const extraction = extractSvgColors(svg);
  return {
    kind: 'svg',
    path,
    svg,
    extraction,
    sources: extraction.colors.map((c) => ({ rgb: c.rgb, weight: c.count, hex: c.hex })),
    background: svgBackground(extraction),
    notes: extraction.notes,
  };
}

export async function analyze(path: string): Promise<Analysis> {
  if (inputKind(path) === 'svg') return analyzeSvg(path);
  throw new Error(`${path}: raster input is not supported yet`);
}
