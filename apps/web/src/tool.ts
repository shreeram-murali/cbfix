import { site } from 'virtual:cbfix-content';
import { h, clear } from './dom.ts';
import { fmt } from './content-schema.ts';
import { createDropzone } from './ui/dropzone.ts';
import { renderGrid, GRID_VIEWS } from './ui/grid.ts';
import { loadFigure, UnsupportedFileError, LARGE_IMAGE_PIXELS, type LoadedFigure } from './load.ts';
import { call } from './worker-client.ts';

interface State {
  figure: LoadedFigure | null;
  severity: number;
}

export function mountTool(root: HTMLElement): void {
  const state: State = { figure: null, severity: 1 };
  const status = h('p', { class: 'status', role: 'status', 'aria-live': 'polite' });
  const notices = h('div', {});
  const gridSection = h('section', { class: 'panel', 'aria-labelledby': 'grid-heading', hidden: true });
  const gridBody = h('div', {});
  gridSection.append(h('h2', { id: 'grid-heading' }, site.grid.heading), gridBody);

  const setStatus = (text: string, error = false) => {
    status.textContent = text;
    status.classList.toggle('error', error);
  };

  async function handleFile(file: Blob, name: string) {
    setStatus(fmt(site.dropzone.loading, { name }));
    clear(notices);
    try {
      state.figure = await loadFigure(file, name);
    } catch (e) {
      const msg =
        e instanceof UnsupportedFileError
          ? fmt(site.errors.unsupportedType, { name })
          : fmt(site.errors.decodeFailed, { name });
      setStatus(msg, true);
      return;
    }
    const fig = state.figure;
    if (fig.image.width * fig.image.height > LARGE_IMAGE_PIXELS) {
      notices.append(
        h(
          'p',
          { class: 'notice' },
          fmt(site.errors.largeImage, { megapixels: Math.round((fig.image.width * fig.image.height) / 1e6) }),
        ),
      );
    }
    await refresh();
  }

  async function refresh() {
    const fig = state.figure;
    if (!fig) return;
    setStatus(site.status.analysing);
    try {
      const { views } = await call('simulateViews', {
        image: fig.preview,
        views: GRID_VIEWS,
        severity: state.severity,
      });
      renderGrid(gridBody, [{ label: site.grid.original, views }]);
      gridSection.hidden = false;
      setStatus(site.status.ready);
    } catch (e) {
      setStatus(fmt(site.errors.workerFailed, { message: (e as Error).message }), true);
    }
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
      ),
      status,
      notices,
    ),
    gridSection,
  );
}
