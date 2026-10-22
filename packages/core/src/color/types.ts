/** sRGB colour with channels in 0–255 (may be fractional during computation). */
export type RGB = [number, number, number];

/** A generic 3-vector (linear RGB 0–1, OKLab, CIELAB, XYZ…). */
export type Vec3 = [number, number, number];

/** A raster image in straight (non-premultiplied) RGBA, 8 bits per channel, row-major. */
export interface RasterImage {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export function createImage(width: number, height: number): RasterImage {
  return { width, height, data: new Uint8ClampedArray(width * height * 4) };
}

export function cloneImage(image: RasterImage): RasterImage {
  return { width: image.width, height: image.height, data: new Uint8ClampedArray(image.data) };
}
