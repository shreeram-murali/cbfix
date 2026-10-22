/** Load a figure file in the browser: decode rasters, keep SVG source, make preview-size copies. */
import type { RasterImage } from '@cbfix/core';

export type FigureKind = 'svg' | 'png' | 'jpeg' | 'webp' | 'tiff';

export interface LoadedFigure {
  name: string;
  kind: FigureKind;
  /** Original file bytes (used to read DPI and to re-encode). */
  bytes: Uint8Array;
  /** SVG source text, for SVG input. */
  svgText?: string;
  /** Full-resolution pixels (rasters) or a rasterisation at preview size (SVG). */
  image: RasterImage;
  /** A copy no larger than PREVIEW_MAX on its long side, for the comparison grid. */
  preview: RasterImage;
}

export const PREVIEW_MAX = 1400;
export const LARGE_IMAGE_PIXELS = 25_000_000;

const EXT: Record<string, FigureKind> = {
  svg: 'svg',
  png: 'png',
  jpg: 'jpeg',
  jpeg: 'jpeg',
  webp: 'webp',
  tif: 'tiff',
  tiff: 'tiff',
};
const MIME: Record<string, FigureKind> = {
  'image/svg+xml': 'svg',
  'image/png': 'png',
  'image/jpeg': 'jpeg',
  'image/webp': 'webp',
  'image/tiff': 'tiff',
};

export function detectKind(name: string, mime: string): FigureKind | null {
  const ext = name.toLowerCase().split('.').pop() ?? '';
  return EXT[ext] ?? MIME[mime] ?? null;
}

export class UnsupportedFileError extends Error {}
export class DecodeError extends Error {}

function canvas(width: number, height: number): OffscreenCanvas | HTMLCanvasElement {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(width, height);
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  return c;
}

function context2d(c: OffscreenCanvas | HTMLCanvasElement) {
  const ctx = c.getContext('2d', { willReadFrequently: true }) as
    CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  if (!ctx) throw new DecodeError('Canvas 2D is not available');
  return ctx;
}

function drawToRaster(source: CanvasImageSource, width: number, height: number): RasterImage {
  const c = canvas(width, height);
  const ctx = context2d(c);
  ctx.drawImage(source, 0, 0, width, height);
  const id = ctx.getImageData(0, 0, width, height);
  return { width, height, data: id.data };
}

/** Downscale for preview with the browser's resampler (area-averaging in practice). */
export function downscale(image: RasterImage, max = PREVIEW_MAX): RasterImage {
  const scale = Math.min(1, max / Math.max(image.width, image.height));
  if (scale === 1) return image;
  const src = canvas(image.width, image.height);
  context2d(src).putImageData(
    new ImageData(new Uint8ClampedArray(image.data), image.width, image.height),
    0,
    0,
  );
  const w = Math.max(1, Math.round(image.width * scale));
  const h = Math.max(1, Math.round(image.height * scale));
  const dst = canvas(w, h);
  const ctx = context2d(dst);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, 0, 0, w, h);
  return { width: w, height: h, data: ctx.getImageData(0, 0, w, h).data };
}

/** Rasterise SVG text with the browser's renderer, scaled so the long side is `max` px. */
export async function rasterizeSvg(svgText: string, max = PREVIEW_MAX): Promise<RasterImage> {
  const url = URL.createObjectURL(new Blob([svgText], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    let w = img.naturalWidth || 800;
    let h = img.naturalHeight || 600;
    const scale = max / Math.max(w, h);
    w = Math.round(w * scale);
    h = Math.round(h * scale);
    return drawToRaster(img, w, h);
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function decodeRaster(blob: Blob, kind: FigureKind, bytes: Uint8Array): Promise<RasterImage> {
  if (kind === 'tiff') {
    const { decodeTiff } = await import('./tiff.ts');
    return decodeTiff(bytes);
  }
  const bitmap = await createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  try {
    return drawToRaster(bitmap, bitmap.width, bitmap.height);
  } finally {
    bitmap.close();
  }
}

export async function loadFigure(file: Blob, name: string): Promise<LoadedFigure> {
  const kind = detectKind(name, file.type);
  if (!kind) throw new UnsupportedFileError(name);
  const bytes = new Uint8Array(await file.arrayBuffer());
  try {
    if (kind === 'svg') {
      const svgText = new TextDecoder().decode(bytes);
      const image = await rasterizeSvg(svgText);
      return { name, kind, bytes, svgText, image, preview: image };
    }
    const image = await decodeRaster(file, kind, bytes);
    return { name, kind, bytes, image, preview: downscale(image) };
  } catch (e) {
    if (e instanceof UnsupportedFileError) throw e;
    throw new DecodeError(e instanceof Error ? e.message : String(e));
  }
}

/** Draw a raster into a new <canvas> element. */
export function toCanvas(image: RasterImage, label?: string): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = image.width;
  c.height = image.height;
  const ctx = c.getContext('2d')!;
  ctx.putImageData(new ImageData(new Uint8ClampedArray(image.data), image.width, image.height), 0, 0);
  if (label) {
    c.setAttribute('role', 'img');
    c.setAttribute('aria-label', label);
  }
  return c;
}
