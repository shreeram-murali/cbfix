import { site } from 'virtual:cbfix-content';
import type { RasterImage } from '@cbfix/core';
import { encodePng } from '../png.ts';
import { GRID_VIEWS, viewLabel } from './grid.ts';

/** A labelled PNG grid: rows Original / Fixed × columns of simulated views. Labels come from content/. */
export async function contactSheet(rows: { label: string; views: RasterImage[] }[]): Promise<Uint8Array> {
  const first = rows[0]!.views[0]!;
  const cellW = Math.min(480, first.width);
  const cellH = Math.round((first.height / first.width) * cellW);
  const pad = 16;
  const headH = 40;
  const labelW = 120;
  const footH = 34;
  const width = labelW + GRID_VIEWS.length * (cellW + pad) + pad;
  const height = headH + rows.length * (cellH + pad) + footH;
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = '#111111';
  ctx.textBaseline = 'middle';
  ctx.font = '600 18px system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif';
  ctx.textAlign = 'center';
  GRID_VIEWS.forEach((v, c) =>
    ctx.fillText(viewLabel(v), labelW + pad + c * (cellW + pad) + cellW / 2, headH / 2),
  );
  ctx.textAlign = 'left';
  for (const [r, row] of rows.entries()) {
    const y = headH + r * (cellH + pad);
    ctx.fillStyle = '#111111';
    ctx.fillText(row.label, pad, y + cellH / 2);
    for (const [c, img] of row.views.entries()) {
      const tmp = new OffscreenCanvas(img.width, img.height);
      tmp
        .getContext('2d')!
        .putImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), 0, 0);
      const x = labelW + pad + c * (cellW + pad);
      ctx.drawImage(tmp, x, y, cellW, cellH);
      ctx.strokeStyle = '#888888';
      ctx.strokeRect(x + 0.5, y + 0.5, cellW - 1, cellH - 1);
    }
  }
  ctx.fillStyle = '#444444';
  ctx.font = '14px system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif';
  ctx.fillText(site.grid.tritanNote, pad, height - footH / 2);
  const out = ctx.getImageData(0, 0, width, height);
  return encodePng({ width, height, data: out.data }, { alpha: false });
}
