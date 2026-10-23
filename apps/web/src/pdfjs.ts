/**
 * Page rendering with pdf.js (Mozilla, Apache-2.0), loaded lazily only when a PDF is opened.
 * All of pdf.js's data files are served from this site (see plugins/pdfjs-assets.ts).
 */
import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { RasterImage } from '@cbfix/core';

GlobalWorkerOptions.workerSrc = workerUrl;
const base = `${import.meta.env.BASE_URL}pdfjs/`;

export interface PdfHandle {
  doc: PDFDocumentProxy;
  /** Free pdf.js resources for this document. */
  close(): Promise<void>;
}

export async function openPdf(bytes: Uint8Array): Promise<PdfHandle> {
  const task = getDocument({
    data: bytes.slice(), // pdf.js takes ownership of the buffer
    cMapUrl: `${base}cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${base}standard_fonts/`,
    iccUrl: `${base}iccs/`,
    wasmUrl: `${base}wasm/`,
    verbosity: 0,
  });
  return { doc: await task.promise, close: () => task.destroy() };
}

/** Render a page (1-based) so that its long side is `maxSide` pixels, on white. */
export async function renderPage(
  handle: PdfHandle,
  pageNumber: number,
  maxSide = 1400,
): Promise<RasterImage> {
  const page = await handle.doc.getPage(pageNumber);
  const unit = page.getViewport({ scale: 1 });
  const scale = maxSide / Math.max(unit.width, unit.height);
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(viewport.width);
  canvas.height = Math.round(viewport.height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvas, canvasContext: ctx, viewport }).promise;
  const id = ctx.getImageData(0, 0, canvas.width, canvas.height);
  page.cleanup();
  return { width: id.width, height: id.height, data: id.data };
}
