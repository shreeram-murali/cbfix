/** A labelled grid of images (e.g. rows Original/Fixed × columns of CVD views), as a PNG. */
import sharp, { type OverlayOptions } from 'sharp';
import type { RasterImage } from '@cbfix/core';

export interface SheetRow {
  label: string;
  images: RasterImage[];
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export async function contactSheet(
  rows: SheetRow[],
  columnLabels: string[],
  opts: { cellWidth?: number; footnote?: string } = {},
): Promise<Buffer> {
  const first = rows[0]?.images[0];
  if (!first) throw new Error('contact sheet needs at least one image');
  const cellW = Math.min(opts.cellWidth ?? 480, first.width);
  const cellH = Math.round((first.height / first.width) * cellW);
  const pad = 16;
  const headH = 36;
  const rowLabelW = rows.length > 1 ? 110 : 0;
  const footH = opts.footnote ? 30 : 0;
  const width = rowLabelW + columnLabels.length * (cellW + pad) + pad;
  const height = headH + rows.length * (cellH + pad) + pad + footH;

  const text: string[] = [];
  columnLabels.forEach((label, c) => {
    const x = rowLabelW + pad + c * (cellW + pad) + cellW / 2;
    text.push(
      `<text x="${x}" y="24" text-anchor="middle" font-size="18" font-weight="600">${esc(label)}</text>`,
    );
  });
  if (rowLabelW) {
    rows.forEach((row, r) => {
      const y = headH + r * (cellH + pad) + cellH / 2;
      text.push(`<text x="${pad}" y="${y}" font-size="18" font-weight="600">${esc(row.label)}</text>`);
    });
  }
  if (opts.footnote) {
    text.push(`<text x="${pad}" y="${height - 10}" font-size="13" fill="#444">${esc(opts.footnote)}</text>`);
  }
  const overlay = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" font-family="Helvetica, Arial, sans-serif" fill="#111">${text.join('')}</svg>`,
  );

  const composites: OverlayOptions[] = [{ input: overlay, top: 0, left: 0 }];
  for (const [r, row] of rows.entries()) {
    for (const [c, img] of row.images.entries()) {
      const cell = await sharp(Buffer.from(img.data.buffer, img.data.byteOffset, img.data.byteLength), {
        raw: { width: img.width, height: img.height, channels: 4 },
      })
        .resize(cellW, cellH, { fit: 'contain', background: '#ffffff' })
        .png()
        .toBuffer();
      composites.push({
        input: cell,
        left: rowLabelW + pad + c * (cellW + pad),
        top: headH + r * (cellH + pad),
      });
    }
  }
  return sharp({ create: { width, height, channels: 4, background: '#ffffff' } })
    .composite(composites)
    .png()
    .toBuffer();
}
