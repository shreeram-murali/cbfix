/** Node implementation of the PDF codec: zlib for Flate, sharp (libjpeg) for embedded JPEGs. */
import { deflateSync, inflateSync, constants } from 'node:zlib';
import sharp from 'sharp';
import type { PdfImageCodec } from '@cbfix/core';

export const nodePdfCodec: PdfImageCodec = {
  async inflate(data) {
    // Some writers produce streams with a bad or missing checksum: flush what can be decoded.
    try {
      return new Uint8Array(inflateSync(data));
    } catch {
      return new Uint8Array(inflateSync(data, { finishFlush: constants.Z_SYNC_FLUSH }));
    }
  },
  async deflate(data) {
    return new Uint8Array(deflateSync(data, { level: 9 }));
  },
  async decodeJpeg(data) {
    const { data: raw, info } = await sharp(data)
      .toColourspace('srgb')
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    return {
      width: info.width,
      height: info.height,
      data: new Uint8ClampedArray(raw.buffer, raw.byteOffset, raw.byteLength),
    };
  },
};
