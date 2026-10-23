import { site } from 'virtual:cbfix-content';
import { isLossyEncoding, type RasterImage } from '@cbfix/core';
import { h, clear } from './dom.ts';
import { fmt } from './content-schema.ts';
import { createDropzone } from './ui/dropzone.ts';
import { renderGrid, GRID_VIEWS } from './ui/grid.ts';
import { renderCompare } from './ui/compare.ts';
import { contactSheet } from './ui/contactsheet.ts';
import { renderColours, type Overrides } from './ui/colours.ts';
import { renderControls, type ControlValues } from './ui/controls.ts';
import { renderReports, renderColormapReports } from './ui/report.ts';
import { renderDownloads, figureLabel, type DownloadItem } from './ui/downloads.ts';
import { noticeText } from './messages.ts';
import {
  loadFigure,
  rasterizeSvg,
  UnsupportedFileError,
  LARGE_IMAGE_PIXELS,
  type LoadedFigure,
} from './load.ts';
import { call, onProgress } from './worker-client.ts';
import type { AnalysisResult, FixResult } from './worker-protocol.ts';
import { encodeFigure } from './encode.ts';

interface State {
  figure: LoadedFigure | null;
  analysis: AnalysisResult | null;
  controls: ControlValues;
  overrides: Overrides;
  result: FixResult | null;
  originalViews: RasterImage[] | null;
  /** Bumped on every new request so stale results are dropped. */
  generation: number;
}

export function mountTool(root: HTMLElement): void {
  const state: State = {
    figure: null,
    analysis: null,
    controls: { palette: '', strategy: 'similar', grey: 'advisory', severity: 1, mode: 'auto', colormap: '' },
    overrides: {},
    result: null,
    originalViews: null,
    generation: 0,
  };

  const status = h('p', { class: 'status', role: 'status', 'aria-live': 'polite' });
  const notices = h('div', {});
  const panel = (id: string, title: string) => {
    const body = h('div', {});
    const section = h('section', { class: 'panel', 'aria-labelledby': id }, h('h2', { id }, title), body);
    return { section, body };
  };
  const colours = panel('colours-heading', site.colours.heading);
  const controls = panel('controls-heading', site.controls.heading);
  const grid = panel('grid-heading', site.grid.heading);
  const report = panel('report-heading', site.report.heading);
  const downloads = panel('downloads-heading', site.downloads.heading);
  const results = h(
    'div',
    { class: 'results', hidden: true },
    h(
      'div',
      { class: 'results-layout' },
      h('div', {}, controls.section, colours.section),
      h('div', {}, grid.section, report.section),
    ),
    downloads.section,
  );

  const setStatus = (text: string, error = false) => {
    status.textContent = text;
    status.classList.toggle('error', error);
  };
  onProgress((fraction) => setStatus(`${site.status.fixing} ${Math.round(fraction * 100)}%`));
  const fail = (e: unknown) =>
    setStatus(fmt(site.errors.workerFailed, { message: e instanceof Error ? e.message : String(e) }), true);

  async function handleFile(file: Blob, name: string) {
    setStatus(fmt(site.dropzone.loading, { name }));
    clear(notices);
    const gen = ++state.generation;
    if (/\.pdf$/i.test(name) || file.type === 'application/pdf') {
      state.figure = null;
      state.analysis = null;
      const { runPdf } = await import('./pdf-flow.ts');
      await runPdf(
        file,
        name,
        {
          controls,
          colours,
          grid,
          report,
          downloads,
          results,
          setStatus,
          fail,
          isCurrent: () => gen === state.generation,
        },
        state.controls,
      );
      return;
    }
    let fig: LoadedFigure;
    try {
      fig = await loadFigure(file, name);
    } catch (e) {
      setStatus(
        e instanceof UnsupportedFileError
          ? fmt(site.errors.unsupportedType, { name })
          : fmt(site.errors.decodeFailed, { name }),
        true,
      );
      return;
    }
    if (gen !== state.generation) return;
    state.figure = fig;
    state.overrides = {};
    state.result = null;
    if (fig.image.width * fig.image.height > LARGE_IMAGE_PIXELS) {
      notices.append(
        h(
          'p',
          { class: 'notice' },
          fmt(site.errors.largeImage, { megapixels: Math.round((fig.image.width * fig.image.height) / 1e6) }),
        ),
      );
    }
    setStatus(site.status.analysing);
    try {
      if (fig.kind === 'svg') await call('setFigure', { kind: 'svg', svgText: fig.svgText! });
      else {
        await call('setFigure', {
          kind: 'raster',
          image: fig.image,
          preview: fig.preview,
          lossy: isLossyEncoding(fig.bytes),
        });
      }
      state.analysis = await call('analyze', {});
      state.originalViews = (
        await call('simulateViews', {
          image: fig.preview,
          views: GRID_VIEWS,
          severity: state.controls.severity,
        })
      ).views;
    } catch (e) {
      fail(e);
      return;
    }
    if (gen !== state.generation) return;
    await runFix();
  }

  async function runFix() {
    const fig = state.figure;
    const analysis = state.analysis;
    if (!fig || !analysis) return;
    const gen = ++state.generation;
    setStatus(site.status.fixing);
    const overrides: Record<string, string> = {};
    const preserve: string[] = [];
    for (const [src, v] of Object.entries(state.overrides)) {
      if (v === 'keep') preserve.push(src);
      else overrides[src] = v;
    }
    try {
      const c = state.controls;
      const result = await call('fix', {
        palette: c.palette || undefined,
        strategy: c.strategy,
        grey: c.grey,
        severity: c.severity,
        overrides,
        preserve,
        mode: c.mode,
        colormap: c.colormap || undefined,
      });
      const fixedPreview =
        fig.kind === 'svg' && result.svg ? await rasterizeSvg(result.svg) : (result.preview ?? fig.preview);
      const { views } = await call('simulateViews', {
        image: fixedPreview,
        views: GRID_VIEWS,
        severity: c.severity,
      });
      if (gen !== state.generation) return;
      state.result = result;
      render(views);
      setStatus(site.status.ready);
    } catch (e) {
      if (gen === state.generation) fail(e);
    }
  }

  async function refreshOriginalViews() {
    if (!state.figure) return;
    state.originalViews = (
      await call('simulateViews', {
        image: state.figure.preview,
        views: GRID_VIEWS,
        severity: state.controls.severity,
      })
    ).views;
  }

  function render(fixedViews: RasterImage[]) {
    const { figure: fig, analysis, result } = state;
    if (!fig || !analysis || !result) return;
    results.hidden = false;

    renderControls(
      controls.body,
      state.controls,
      {
        raster: analysis.kind === 'raster',
        usedPalette: result.assignment?.paletteId,
        activeMode: result.mode,
      },
      async (next) => {
        const severityChanged = next.severity !== state.controls.severity;
        state.controls = next;
        if (severityChanged) await refreshOriginalViews();
        await runFix();
      },
    );

    if (result.assignment) {
      colours.section.hidden = false;
      renderColours(colours.body, analysis.colors, result.assignment, state.overrides, (next) => {
        state.overrides = next;
        void runFix();
      });
    } else {
      colours.section.hidden = true;
    }

    const gridRows = [
      { label: site.grid.original, views: state.originalViews ?? [] },
      { label: site.grid.fixed, views: fixedViews },
    ];
    clear(grid.body);
    const gridBox = h('div', {});
    const compareBox = h('div', { class: 'compare-box' });
    grid.body.append(gridBox, compareBox);
    renderGrid(gridBox, gridRows);
    if (state.originalViews) renderCompare(compareBox, state.originalViews, fixedViews);

    clear(report.body);
    if (analysis.figureKind) {
      const kindLabel = {
        categorical: site.report.kindCategorical,
        continuous: site.report.kindContinuous,
        photographic: site.report.kindPhotographic,
        mixed: site.report.kindMixed,
      }[analysis.figureKind];
      report.body.append(
        h(
          'p',
          {},
          fmt(site.report.detected, {
            kind: kindLabel,
            confidence: Math.round((analysis.confidence ?? 0) * 100),
          }),
        ),
      );
    }
    const allNotices = [...analysis.notes, ...result.notices];
    if (allNotices.length) {
      report.body.append(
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
    const reportsBox = h('div', {});
    report.body.append(reportsBox);
    if (result.assignment) renderReports(reportsBox, result.assignment.before, result.assignment.after);
    else if (result.colormap)
      renderColormapReports(reportsBox, result.colormap.before, result.colormap.after);
    else if (result.mode === 'daltonize' || result.mode === 'swap-rg') {
      reportsBox.append(h('p', {}, site.report.photoModeNote));
    }

    const base = fig.name.replace(/\.[^.]+$/, '');
    const items: DownloadItem[] = [
      {
        label: figureLabel(fig.kind),
        make: async () => encodeFigure(fig, result, () => call('exportFixed', {}).then((r) => r.image)),
      },
      {
        label: site.downloads.contactSheet,
        make: async () => ({
          blob: new Blob([(await contactSheet(gridRows)) as BlobPart], { type: 'image/png' }),
          filename: `${base}_cbfix-simulations.png`,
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
                  input: fig.name,
                  analysis,
                  palette: result.assignment?.paletteId,
                  mapping: result.assignment?.mapping,
                  entries: result.assignment?.entries,
                  before: result.assignment?.before,
                  after: result.assignment?.after,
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
    renderDownloads(downloads.body, items, result.snippets, {
      lossyWarning: fig.kind === 'jpeg' || fig.kind === 'webp',
      onError: fail,
    });
  }

  root.append(
    h('p', { class: 'privacy-notice' }, site.privacyNotice),
    h(
      'section',
      { class: 'panel', 'aria-labelledby': 'load-heading' },
      h('h2', { id: 'load-heading' }, site.dropzone.heading),
      createDropzone(
        (f, n) => void handleFile(f, n),
        () => setStatus(site.errors.noImageInClipboard, true),
        async () => {
          try {
            const res = await fetch(`${import.meta.env.BASE_URL}example.svg`);
            await handleFile(await res.blob(), 'example-figure.svg');
          } catch (e) {
            fail(e);
          }
        },
      ),
      status,
      notices,
    ),
    results,
  );
}
