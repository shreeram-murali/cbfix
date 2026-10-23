/** Raster and SVG file I/O for the CLI, using sharp (libvips). */
import { readFile, writeFile, access } from 'node:fs/promises';
import { basename, dirname, extname, join } from 'node:path';
import sharp from 'sharp';
import { isLossyEncoding, type RasterImage } from '@cbfix/core';

export type RasterFormat = 'png' | 'jpeg' | 'tiff' | 'webp';
export type InputKind = 'svg' | 'pdf' | RasterFormat;

const EXT_KIND: Record<string, InputKind> = {
  '.svg': 'svg',
  '.png': 'png',
  '.jpg': 'jpeg',
  '.jpeg': 'jpeg',
  '.tif': 'tiff',
  '.tiff': 'tiff',
  '.webp': 'webp',
  '.pdf': 'pdf',
};

export const SUPPORTED_EXTENSIONS = Object.keys(EXT_KIND);

export function inputKind(path: string): InputKind {
  const kind = EXT_KIND[extname(path).toLowerCase()];
  if (!kind) {
    throw new Error(
      `${basename(path)}: unsupported file type. Supported: ${SUPPORTED_EXTENSIONS.join(', ')}`,
    );
  }
  return kind;
}

export interface RasterMeta {
  format: RasterFormat;
  /** Pixels per inch, if the file records one. */
  density?: number;
  hasAlpha: boolean;
  /** Bits per channel of the source (8 or 16). */
  bitDepth: number;
  /** JPEG or lossy WebP. */
  lossy: boolean;
}

export interface LoadedRaster {
  image: RasterImage;
  meta: RasterMeta;
}

function toRaster(data: Buffer, width: number, height: number): RasterImage {
  return { width, height, data: new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength) };
}

/** Decode a raster file to straight RGBA8. EXIF orientation is left as stored (not applied). */
export async function readRaster(path: string): Promise<LoadedRaster> {
  const bytes = await readFile(path);
  const input = sharp(bytes, { limitInputPixels: false });
  const md = await input.metadata();
  const format = md.format;
  if (format !== 'png' && format !== 'jpeg' && format !== 'tiff' && format !== 'webp') {
    throw new Error(`${basename(path)}: unsupported image format "${md.format}"`);
  }
  const { data, info } = await input
    .toColourspace('srgb')
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const depth = md.depth === 'ushort' ? 16 : 8;
  return {
    image: toRaster(data, info.width, info.height),
    meta: {
      format,
      density: md.density,
      hasAlpha: md.hasAlpha ?? false,
      bitDepth: depth,
      lossy: isLossyEncoding(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)),
    },
  };
}

/**
 * The sharp density to pass so an SVG renders at `dpi`. libvips applies the density twice for
 * SVGs sized in physical units (pt, in, mm), giving (dpi/72)² scaling instead of dpi/72; detect
 * that by probing and compensate with √.
 */
export async function svgDensity(svg: Buffer, dpi: number): Promise<number> {
  if (dpi === 72) return 72;
  // metadata() doesn't render, so lifting the pixel limit here is safe (the doubled size can be huge).
  const base = (await sharp(svg, { density: 72, limitInputPixels: false }).metadata()).width ?? 0;
  const probe = (await sharp(svg, { density: dpi, limitInputPixels: false }).metadata()).width ?? 0;
  const linear = base * (dpi / 72);
  return Math.abs(probe - linear) <= 2 ? dpi : 72 * Math.sqrt(dpi / 72);
}

/** Rasterise an SVG string at a given DPI (librsvg via sharp). Units: 1 pt (or 1 px) = 1/72 in. */
export async function rasterizeSvg(svg: string, density = 150): Promise<RasterImage> {
  const buf = Buffer.from(svg);
  const { data, info } = await sharp(buf, {
    density: await svgDensity(buf, density),
    limitInputPixels: false,
  })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return toRaster(data, info.width, info.height);
}

/** Encode RGBA8 to a file, keeping format, DPI and (absence of) alpha from the source. */
export async function encodeRaster(image: RasterImage, meta: Partial<RasterMeta> & { format: RasterFormat }) {
  let pipe = sharp(Buffer.from(image.data.buffer, image.data.byteOffset, image.data.byteLength), {
    raw: { width: image.width, height: image.height, channels: 4 },
    limitInputPixels: false,
  });
  if (meta.hasAlpha === false) pipe = pipe.removeAlpha();
  switch (meta.format) {
    case 'png':
      pipe = pipe.png({ compressionLevel: 9, adaptiveFiltering: true });
      break;
    case 'jpeg':
      pipe = pipe.jpeg({ quality: 95, chromaSubsampling: '4:4:4', mozjpeg: true });
      break;
    case 'tiff':
      pipe = pipe.tiff({ compression: 'lzw' });
      break;
    case 'webp':
      pipe = pipe.webp({ lossless: true });
      break;
  }
  if (meta.density) pipe = pipe.withMetadata({ density: meta.density });
  return pipe.toBuffer();
}

export async function writeRaster(
  path: string,
  image: RasterImage,
  meta: Partial<RasterMeta> & { format: RasterFormat },
) {
  await writeFile(path, await encodeRaster(image, meta));
}

export async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

/** "fig.png" → "fig_cbsafe.png" (or into outdir). */
export function derivedPath(
  input: string,
  suffix: string,
  opts: { outdir?: string; ext?: string } = {},
): string {
  const ext = opts.ext ?? extname(input);
  const name = basename(input, extname(input)) + suffix + ext;
  return join(opts.outdir ?? dirname(input), name);
}
