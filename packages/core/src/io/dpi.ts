/**
 * Read and write resolution (DPI) metadata directly in encoded file bytes, for environments whose
 * encoders drop it (the browser canvas writes PNG without pHYs and JPEG with a 1:1 aspect JFIF header).
 * - PNG: pHYs chunk (PNG spec §11.3.5.3), pixels per metre.
 * - JPEG: JFIF APP0 segment (JFIF 1.02), units 1 = dots per inch, 2 = dots per cm.
 */

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

let crcTable: Uint32Array | null = null;
/** CRC-32 (ISO 3309 / PNG). */
export function crc32(bytes: Uint8Array, start = 0, end = bytes.length): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (let i = start; i < end; i++) c = crcTable[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const u32 = (b: Uint8Array, o: number) =>
  ((b[o]! << 24) | (b[o + 1]! << 16) | (b[o + 2]! << 8) | b[o + 3]!) >>> 0;
const u16 = (b: Uint8Array, o: number) => (b[o]! << 8) | b[o + 1]!;

export function isPng(bytes: Uint8Array): boolean {
  return PNG_SIGNATURE.every((v, i) => bytes[i] === v);
}

export function isJpeg(bytes: Uint8Array): boolean {
  return bytes[0] === 0xff && bytes[1] === 0xd8;
}

interface PngChunk {
  type: string;
  offset: number; // start of length field
  length: number; // data length
}

function pngChunks(bytes: Uint8Array): PngChunk[] {
  const out: PngChunk[] = [];
  let o = 8;
  while (o + 8 <= bytes.length) {
    const length = u32(bytes, o);
    const type = String.fromCharCode(bytes[o + 4]!, bytes[o + 5]!, bytes[o + 6]!, bytes[o + 7]!);
    out.push({ type, offset: o, length });
    o += 12 + length;
    if (type === 'IEND') break;
  }
  return out;
}

/** DPI from a PNG's pHYs chunk, or undefined if absent / not in metres. */
export function readPngDpi(bytes: Uint8Array): number | undefined {
  if (!isPng(bytes)) return undefined;
  const phys = pngChunks(bytes).find((c) => c.type === 'pHYs');
  if (!phys || phys.length !== 9) return undefined;
  const d = phys.offset + 8;
  if (bytes[d + 8] !== 1) return undefined;
  return Math.round(u32(bytes, d) * 0.0254 * 100) / 100;
}

/** Return a copy of the PNG with a pHYs chunk for `dpi` (replacing any existing one). */
export function writePngDpi(bytes: Uint8Array, dpi: number): Uint8Array {
  if (!isPng(bytes)) throw new Error('Not a PNG');
  const chunks = pngChunks(bytes);
  const ihdr = chunks.find((c) => c.type === 'IHDR');
  if (!ihdr) throw new Error('PNG without IHDR');
  const ppm = Math.round(dpi / 0.0254);
  const chunk = new Uint8Array(21);
  const dv = new DataView(chunk.buffer);
  dv.setUint32(0, 9);
  chunk.set([0x70, 0x48, 0x59, 0x73], 4); // "pHYs"
  dv.setUint32(8, ppm);
  dv.setUint32(12, ppm);
  chunk[16] = 1;
  dv.setUint32(17, crc32(chunk, 4, 17));

  const parts: Uint8Array[] = [bytes.subarray(0, ihdr.offset + 12 + ihdr.length), chunk];
  let pos = ihdr.offset + 12 + ihdr.length;
  for (const c of chunks) {
    if (c.type !== 'pHYs' || c.offset < pos) continue;
    parts.push(bytes.subarray(pos, c.offset));
    pos = c.offset + 12 + c.length;
  }
  parts.push(bytes.subarray(pos));
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

function findJfif(bytes: Uint8Array): number | undefined {
  // Walk marker segments after SOI until start of scan.
  let o = 2;
  while (o + 4 <= bytes.length && bytes[o] === 0xff) {
    const marker = bytes[o + 1]!;
    if (marker === 0xda || marker === 0xd9) break;
    const len = u16(bytes, o + 2);
    if (marker === 0xe0 && String.fromCharCode(...bytes.subarray(o + 4, o + 9)) === 'JFIF\0') return o;
    o += 2 + len;
  }
  return undefined;
}

/**
 * XResolution from a JPEG's EXIF block (APP1 "Exif\0\0", TIFF IFD0 tags 0x011A and 0x0128).
 * Many tools (and libvips) record DPI here rather than in JFIF.
 */
export function readJpegExifDpi(bytes: Uint8Array): number | undefined {
  let o = 2;
  while (o + 4 <= bytes.length && bytes[o] === 0xff) {
    const marker = bytes[o + 1]!;
    if (marker === 0xda || marker === 0xd9) break;
    const len = u16(bytes, o + 2);
    if (marker === 0xe1 && String.fromCharCode(...bytes.subarray(o + 4, o + 10)) === 'Exif\0\0') {
      const t = o + 10; // TIFF header
      const le = bytes[t] === 0x49;
      const r16 = (k: number) => (le ? bytes[k]! | (bytes[k + 1]! << 8) : (bytes[k]! << 8) | bytes[k + 1]!);
      const r32 = (k: number) =>
        le
          ? (bytes[k]! | (bytes[k + 1]! << 8) | (bytes[k + 2]! << 16) | (bytes[k + 3]! << 24)) >>> 0
          : u32(bytes, k);
      const ifd = t + r32(t + 4);
      const count = r16(ifd);
      let x: number | undefined;
      let unit = 2;
      for (let e = 0; e < count; e++) {
        const entry = ifd + 2 + e * 12;
        const tag = r16(entry);
        if (tag === 0x011a) {
          const off = t + r32(entry + 8);
          const den = r32(off + 4);
          if (den) x = r32(off) / den;
        } else if (tag === 0x0128) unit = r16(entry + 8);
      }
      if (!x) return undefined;
      if (unit === 3) return Math.round(x * 2.54 * 100) / 100;
      return unit === 2 ? x : undefined;
    }
    o += 2 + len;
  }
  return undefined;
}

/** DPI of a JPEG: EXIF if present (as libvips and most editors read it), else the JFIF header. */
export function readJpegDpi(bytes: Uint8Array): number | undefined {
  if (!isJpeg(bytes)) return undefined;
  const exif = readJpegExifDpi(bytes);
  if (exif) return exif;
  const o = findJfif(bytes);
  if (o === undefined) return undefined;
  const units = bytes[o + 11];
  const x = u16(bytes, o + 12);
  if (units === 1) return x;
  if (units === 2) return Math.round(x * 2.54 * 100) / 100;
  return undefined;
}

/** Return a copy of the JPEG whose JFIF header records `dpi` (inserting a JFIF segment if needed). */
export function writeJpegDpi(bytes: Uint8Array, dpi: number): Uint8Array {
  if (!isJpeg(bytes)) throw new Error('Not a JPEG');
  const d = Math.max(1, Math.min(65535, Math.round(dpi)));
  const o = findJfif(bytes);
  if (o !== undefined) {
    const out = new Uint8Array(bytes);
    out[o + 11] = 1;
    out[o + 12] = d >> 8;
    out[o + 13] = d & 255;
    out[o + 14] = d >> 8;
    out[o + 15] = d & 255;
    return out;
  }
  const app0 = new Uint8Array([
    0xff,
    0xe0,
    0x00,
    0x10,
    0x4a,
    0x46,
    0x49,
    0x46,
    0x00,
    0x01,
    0x02,
    0x01,
    d >> 8,
    d & 255,
    d >> 8,
    d & 255,
    0,
    0,
  ]);
  const out = new Uint8Array(bytes.length + app0.length);
  out.set(bytes.subarray(0, 2), 0);
  out.set(app0, 2);
  out.set(bytes.subarray(2), 2 + app0.length);
  return out;
}

/** DPI of an encoded PNG or JPEG, if recorded. */
export function readDpi(bytes: Uint8Array): number | undefined {
  if (isPng(bytes)) return readPngDpi(bytes);
  if (isJpeg(bytes)) return readJpegDpi(bytes);
  return undefined;
}

/** True for JPEG and lossy (VP8) WebP; false for PNG, TIFF and lossless (VP8L) WebP. */
export function isLossyEncoding(bytes: Uint8Array): boolean {
  if (isJpeg(bytes)) return true;
  const tag = (o: number) => String.fromCharCode(...bytes.subarray(o, o + 4));
  if (tag(0) === 'RIFF' && tag(8) === 'WEBP') {
    // Simple (VP8 / VP8L) or extended (VP8X followed by chunks) layout: look for the first image chunk.
    for (let o = 12; o + 8 <= bytes.length;) {
      const t = tag(o);
      if (t === 'VP8L') return false;
      if (t === 'VP8 ') return true;
      const size = bytes[o + 4]! | (bytes[o + 5]! << 8) | (bytes[o + 6]! << 16) | (bytes[o + 7]! << 24);
      o += 8 + size + (size & 1);
    }
  }
  return false;
}
