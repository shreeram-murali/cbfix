/**
 * The PDF workflow: analyse a whole paper in the worker, fix it with one colour mapping, and show
 * each page (rendered with pdf.js) before and after, in every simulated view. Loaded lazily.
 */
import { site } from 'virtual:cbfix-content';
import type { RasterImage, Verdict } from '@cbfix/core';
import { h, clear } from './dom.ts';
import { fmt } from './content-schema.ts';
import { renderGrid, GRID_VIEWS } from './ui/grid.ts';
import { renderCompare } from './ui/compare.ts';
import { contactSheet } from './ui/contactsheet.ts';
import { renderColours, type Overrides } from './ui/colours.ts';
import { renderControls, type ControlValues } from './ui/controls.ts';
import { reportCard, badge } from './ui/report.ts';
import { renderDownloads, type DownloadItem } from './ui/downloads.ts';
import { noticeText } from './messages.ts';
import { call } from './worker-client.ts';
import { openPdf, renderPage, type PdfHandle } from './pdfjs.ts';
import type { PdfAnalysisResult, PdfFixResult } from './worker-protocol.ts';

export interface Panel {
  section: HTMLElement;
  body: HTMLElement;
}

export interface PdfUi {
  controls: Panel;
  colours: Panel;
  grid: Panel;
  report: Panel;
  downloads: Panel;
  results: HTMLElement;
  setStatus: (text: string, error?: boolean) => void;
  fail: (e: unknown) => void;
  /** False once the user has loaded another file. */
  isCurrent: () => boolean;
}

const PREVIEW_SIDE = 1600;

/** Bounding box of non-white content, padded, so page thumbnails show the figures, not margins. */
function contentBox(img: RasterImage): { x: number; y: number; w: number; h: number } {
  const { width, height, data } = img;
  let x0 = width;
  let y0 = height;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < height; y += 2) {
    for (let x = 0; x < width; x += 2) {
      const i = (y * width + x) * 4;
      if (data[i]! < 245 || data[i + 1]! < 245 || data[i + 2]! < 245) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  if (x1 < 0) return { x: 0, y: 0, w: width, h: height };
  const pad = Math.round(0.02 * Math.max(width, height));
  const x = Math.max(0, x0 - pad);
  const y = Math.max(0, y0 - pad);
  return { x, y, w: Math.min(width, x1 + pad) - x, h: Math.min(height, y1 + pad) - y };
}

function crop(img: RasterImage, b: { x: number; y: number; w: number; h: number }): RasterImage {
  const data = new Uint8ClampedArray(b.w * b.h * 4);
  for (let row = 0; row < b.h; row++) {
    const src = ((b.y + row) * img.width + b.x) * 4;
    data.set(img.data.subarray(src, src + b.w * 4), row * b.w * 4);
  }
  return { width: b.w, height: b.h, data };
}

export async function runPdf(file: Blob, fileName: string, ui: PdfUi, initial: ControlValues): Promise<void> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let analysis: PdfAnalysisResult;
  ui.setStatus(site.status.analysing);
  try {
    analysis = await call('setPdf', { bytes });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    ui.setStatus(
      /encrypted|password/i.test(message)
        ? fmt(site.pdf.encrypted, { name: fileName })
        : fmt(site.pdf.failed, { name: fileName, message }),
      true,
    );
    return;
  }
  if (!ui.isCurrent()) return;
  const original = await openPdf(bytes);
  let fixed: PdfHandle | null = null;
  let result: PdfFixResult | null = null;
  let controls: ControlValues = { ...initial, mode: 'auto' };
  let overrides: Overrides = {};
  let page = 0;
  let generation = 0;
  const originalPages = new Map<number, RasterImage>();

  async function fix() {
    const gen = ++generation;
    ui.setStatus(site.status.fixing);
    const ov: Record<string, string> = {};
    const preserve: string[] = [];
    for (const [src, v] of Object.entries(overrides)) {
      if (v === 'keep') preserve.push(src);
      else ov[src] = v;
    }
    try {
      const r = await call('fixPdf', {
        palette: controls.palette || undefined,
        strategy: controls.strategy,
        grey: controls.grey,
        severity: controls.severity,
        overrides: ov,
        preserve,
        mode: 'auto',
        colormap: controls.colormap || undefined,
      });
      if (gen !== generation || !ui.isCurrent()) return;
      result = r;
      await fixed?.close();
      fixed = await openPdf(r.bytes);
      await show();
    } catch (e) {
      if (gen === generation) ui.fail(e);
    }
  }

  async function show() {
    if (!result || !fixed) return;
    const gen = generation;
    ui.setStatus(fmt(site.pdf.rendering, { n: page + 1 }));
    let before = originalPages.get(page);
    if (!before) {
      before = await renderPage(original, page + 1, PREVIEW_SIDE);
      originalPages.set(page, before);
    }
    const after = await renderPage(fixed, page + 1, PREVIEW_SIDE);
    // Same crop for both, so the before/after slider lines up.
    const box = contentBox(before);
    const [b, a] = await Promise.all([
      call('simulateViews', { image: crop(before, box), views: GRID_VIEWS, severity: controls.severity }),
      call('simulateViews', { image: crop(after, box), views: GRID_VIEWS, severity: controls.severity }),
    ]);
    if (gen !== generation || !ui.isCurrent()) return;
    render(b.views, a.views);
    ui.setStatus(site.status.ready);
  }

  const verdictWord = (v: Verdict) => site.report[v];

  function pageNav(): HTMLElement {
    const total = analysis.pages;
    const select = h(
      'select',
      { id: 'pdf-page', 'aria-label': site.pdf.choosePage },
      Array.from({ length: total }, (_, i) => {
        const rep = result!.pageReports[i];
        const label = rep
          ? `${fmt(site.pdf.pageOf, { n: i + 1, total })} (${verdictWord(rep.before.verdict)} → ${verdictWord(rep.after.verdict)})`
          : fmt(site.pdf.pageOf, { n: i + 1, total });
        return h('option', { value: String(i) }, label);
      }),
    );
    select.value = String(page);
    select.addEventListener('change', () => {
      page = Number(select.value);
      void show();
    });
    const prev = h('button', { type: 'button', class: 'btn secondary', disabled: page === 0 }, site.pdf.prev);
    const next = h(
      'button',
      { type: 'button', class: 'btn secondary', disabled: page >= total - 1 },
      site.pdf.next,
    );
    prev.addEventListener('click', () => {
      page = Math.max(0, page - 1);
      void show();
    });
    next.addEventListener('click', () => {
      page = Math.min(total - 1, page + 1);
      void show();
    });
    return h('div', { class: 'compare-controls pdf-nav' }, prev, select, next);
  }

  function render(beforeViews: RasterImage[], afterViews: RasterImage[]) {
    const r = result!;
    ui.results.hidden = false;

    renderControls(
      ui.controls.body,
      controls,
      { raster: false, pdf: true, usedPalette: r.assignment?.paletteId },
      async (next) => {
        const severityChanged = next.severity !== controls.severity;
        controls = next;
        if (severityChanged) originalPages.clear();
        await fix();
      },
    );

    if (r.assignment) {
      ui.colours.section.hidden = false;
      renderColours(ui.colours.body, analysis.colors, r.assignment, overrides, (next) => {
        overrides = next;
        void fix();
      });
      ui.colours.body.firstElementChild!.textContent = site.pdf.coloursIntro;
    } else {
      ui.colours.section.hidden = true;
    }

    const gridRows = [
      { label: site.grid.original, views: beforeViews },
      { label: site.grid.fixed, views: afterViews },
    ];
    clear(ui.grid.body);
    const gridBox = h('div', {});
    const compareBox = h('div', { class: 'compare-box' });
    ui.grid.body.append(pageNav(), gridBox, compareBox);
    renderGrid(gridBox, gridRows);
    renderCompare(compareBox, beforeViews, afterViews);

    clear(ui.report.body);
    ui.report.body.append(
      h('p', {}, badge(r.verdictBefore), ' → ', badge(r.verdictAfter)),
      h('p', {}, r.scope === 'document' ? site.pdf.scopeDocument : site.pdf.scopePage),
      h('p', {}, fmt(site.pdf.changed, { streams: r.changedStreams, images: r.changedImages })),
    );
    const allNotices = [...analysis.notes, ...r.notices];
    if (allNotices.length) {
      ui.report.body.append(
        h(
          'div',
          { class: 'notice' },
          h('strong', {}, site.report.notesHeading),
          h(
            'ul',
            {},
            allNotices.map((n) => h('li', {}, noticeText(n))),
          ),
        ),
      );
    }
    // Page list: jump to any page.
    ui.report.body.append(
      h('h3', {}, site.pdf.pagesHeading),
      h(
        'ul',
        { class: 'plain page-list' },
        r.pageReports.map((p) => {
          const btn = h(
            'button',
            { type: 'button', class: 'linklike', 'aria-current': p.index === page ? 'true' : undefined },
            fmt(site.pdf.pageVerdict, {
              n: p.index + 1,
              before: verdictWord(p.before.verdict),
              after: verdictWord(p.after.verdict),
            }),
          );
          btn.addEventListener('click', () => {
            page = p.index;
            void show();
          });
          return h('li', {}, btn);
        }),
      ),
    );
    const current = r.pageReports[page];
    if (current) {
      ui.report.body.append(h('h3', {}, fmt(site.pdf.pageOf, { n: page + 1, total: analysis.pages })));
      if (!current.before.colors.length && !current.images.some((i) => i.colormap)) {
        ui.report.body.append(h('p', {}, site.pdf.noColours));
      } else {
        if (current.before.colors.length) {
          ui.report.body.append(
            h(
              'div',
              { class: 'report-columns' },
              reportCard(site.report.original, current.before),
              reportCard(site.report.fixed, current.after),
            ),
          );
        }
        for (const img of current.images) {
          if (img.colormap) ui.report.body.append(h('p', {}, fmt(site.pdf.colourScale, img.colormap)));
        }
      }
    }

    const base = fileName.replace(/\.pdf$/i, '');
    const items: DownloadItem[] = [
      {
        label: site.pdf.download,
        make: async () => ({
          blob: new Blob([r.bytes as BlobPart], { type: 'application/pdf' }),
          filename: `${base}_cbsafe.pdf`,
        }),
      },
      {
        label: site.downloads.contactSheet,
        make: async () => ({
          blob: new Blob([(await contactSheet(gridRows)) as BlobPart], { type: 'image/png' }),
          filename: `${base}_page${page + 1}_cbfix-simulations.png`,
        }),
      },
      {
        label: site.downloads.report,
        make: async () => ({
          blob: new Blob(
            [
              JSON.stringify(
                {
                  tool: 'cbfix',
                  input: fileName,
                  scope: r.scope,
                  palette: r.assignment?.paletteId,
                  mapping: r.assignment?.mapping,
                  verdictBefore: r.verdictBefore,
                  verdictAfter: r.verdictAfter,
                  pages: r.pageReports,
                  notices: allNotices,
                },
                null,
                2,
              ),
            ],
            { type: 'application/json' },
          ),
          filename: `${base}_cbfix-report.json`,
        }),
      },
    ];
    renderDownloads(ui.downloads.body, items, r.snippets, { onError: ui.fail });
  }

  await fix();
}
