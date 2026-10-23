/**
 * Browser (worker) implementation of the PDF codec: CompressionStream for Flate and the browser's
 * own JPEG decoder for embedded JPEG images.
 */
import type { PdfImageCodec, RasterImage } from '@cbfix/core';

async function pipe(data: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const writer = stream.writable.getWriter();
  // Errors surface on the readable side; ignore them here so a truncated stream yields partial data.
  writer.write(data as BufferSource).catch(() => {});
  writer.close().catch(() => {});
  const reader = stream.readable.getReader();
  const chunks: Uint8Array[] = [];
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value as Uint8Array);
    }
  } catch (e) {
    // Some PDF writers leave a bad checksum or trailing bytes: keep what was decoded.
    if (!chunks.length) throw e;
  }
  const out = new Uint8Array(chunks.reduce((s, c) => s + c.length, 0));
  let o = 0;
  for (const c of chunks) {
    out.set(c, o);
    o += c.length;
  }
  return out;
}

export const browserPdfCodec: PdfImageCodec = {
  inflate: (data) => pipe(data, new DecompressionStream('deflate')),
  deflate: (data) => pipe(data, new CompressionStream('deflate')),
  async decodeJpeg(data): Promise<RasterImage> {
    const bitmap = await createImageBitmap(new Blob([data as BlobPart], { type: 'image/jpeg' }), {
      premultiplyAlpha: 'none',
      colorSpaceConversion: 'none',
    });
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    ctx.drawImage(bitmap, 0, 0);
    bitmap.close();
    const id = ctx.getImageData(0, 0, canvas.width, canvas.height);
    return { width: id.width, height: id.height, data: id.data };
  },
};
