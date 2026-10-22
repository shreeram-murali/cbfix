/** Encode the fixed figure for download, in the input's format, keeping DPI. */
import { readDpi, writeJpegDpi, type RasterImage } from '@cbfix/core';
import type { LoadedFigure } from './load.ts';
import { encodePng, hasTransparency } from './png.ts';
import type { FixResult } from './worker-protocol.ts';

const MIME = { png: 'image/png', jpeg: 'image/jpeg', webp: 'image/webp' } as const;

async function canvasEncode(image: RasterImage, type: string, quality?: number): Promise<Uint8Array> {
  const canvas = new OffscreenCanvas(image.width, image.height);
  const ctx = canvas.getContext('2d')!;
  ctx.putImageData(new ImageData(new Uint8ClampedArray(image.data), image.width, image.height), 0, 0);
  const blob = await canvas.convertToBlob({ type, quality });
  return new Uint8Array(await blob.arrayBuffer());
}

export async function encodeFigure(
  fig: LoadedFigure,
  result: FixResult,
  getFullImage: () => Promise<RasterImage>,
): Promise<{ blob: Blob; filename: string }> {
  const base = fig.name.replace(/\.[^.]+$/, '');
  const ext = fig.name.match(/\.([^.]+)$/)?.[1] ?? fig.kind;
  if (fig.kind === 'svg') {
    return {
      blob: new Blob([result.svg ?? fig.svgText ?? ''], { type: 'image/svg+xml' }),
      filename: `${base}_cbsafe.svg`,
    };
  }
  const image = await getFullImage();
  const filename = `${base}_cbsafe.${ext}`;
  if (fig.kind === 'tiff') {
    const { encodeTiff, tiffDpi } = await import('./tiff.ts');
    const bytes = encodeTiff(image, tiffDpi(fig.bytes));
    return { blob: new Blob([bytes as BlobPart], { type: 'image/tiff' }), filename };
  }
  const dpi = readDpi(fig.bytes);
  if (fig.kind === 'png') {
    // Own encoder: keeps RGB vs RGBA as in the input, exact straight alpha, and DPI.
    const bytes = await encodePng(image, { alpha: hasTransparency(fig.image), dpi });
    return { blob: new Blob([bytes as BlobPart], { type: MIME.png }), filename };
  }
  // Canvas encoders are lossy for JPEG and WebP; use the highest quality.
  let bytes = await canvasEncode(image, MIME[fig.kind], fig.kind === 'jpeg' ? 0.95 : 1);
  if (dpi && fig.kind === 'jpeg') bytes = writeJpegDpi(bytes, dpi);
  return { blob: new Blob([bytes as BlobPart], { type: MIME[fig.kind] }), filename };
}
