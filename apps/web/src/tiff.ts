/**
 * TIFF support for the browser, which can't decode TIFF natively. Uses UTIF.js (Photopea, MIT).
 * This module is imported lazily, so the library only downloads when someone opens a TIFF.
 */
import UTIF from 'utif';
import type { RasterImage } from '@cbfix/core';

function firstImageIfd(bytes: Uint8Array) {
  const ifds = UTIF.decode(bytes);
  const ifd = ifds.find((d) => (d['t256'] as number[] | undefined)?.[0]) ?? ifds[0];
  if (!ifd) throw new Error('No image found in TIFF');
  return ifd;
}

export function decodeTiff(bytes: Uint8Array): RasterImage {
  const ifd = firstImageIfd(bytes);
  UTIF.decodeImage(bytes, ifd);
  const rgba = UTIF.toRGBA8(ifd);
  return {
    width: ifd.width,
    height: ifd.height,
    data: new Uint8ClampedArray(rgba.buffer, rgba.byteOffset, rgba.byteLength),
  };
}

/** DPI from XResolution + ResolutionUnit (2 = inch, 3 = cm). */
export function tiffDpi(bytes: Uint8Array): number | undefined {
  try {
    const ifd = firstImageIfd(bytes);
    const x = (ifd['t282'] as number[] | undefined)?.[0];
    if (!x) return undefined;
    const unit = (ifd['t296'] as number[] | undefined)?.[0] ?? 2;
    if (unit === 3) return x * 2.54;
    if (unit === 2) return x;
    return undefined;
  } catch {
    return undefined;
  }
}

/** Encode as uncompressed RGBA TIFF, writing DPI if known. */
export function encodeTiff(image: RasterImage, dpi?: number): Uint8Array {
  const meta: Record<string, unknown> = dpi ? { t282: [dpi], t283: [dpi], t296: [2] } : {};
  return new Uint8Array(
    UTIF.encodeImage(
      new Uint8Array(image.data.buffer, image.data.byteOffset, image.data.byteLength),
      image.width,
      image.height,
      meta,
    ),
  );
}
