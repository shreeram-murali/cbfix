import { site } from 'virtual:cbfix-content';
import type { RasterImage, ViewType } from '@cbfix/core';
import { h, clear } from '../dom.ts';
import { fmt } from '../content-schema.ts';
import { toCanvas } from '../load.ts';

export const GRID_VIEWS: ViewType[] = ['normal', 'protan', 'deutan', 'tritan', 'grey'];

export function viewLabel(v: ViewType): string {
  return site.grid[v];
}

export interface GridRow {
  label: string;
  views: RasterImage[];
}

let dialog: HTMLDialogElement | null = null;

function enlarge(image: RasterImage, title: string): void {
  if (!dialog) {
    dialog = h('dialog', { class: 'enlarge', 'aria-modal': 'true' });
    dialog.addEventListener('click', (e) => {
      if (e.target === dialog) dialog!.close();
    });
    document.body.append(dialog);
  }
  clear(dialog);
  const heading = h('h2', { id: 'enlarge-title' }, title);
  const close = h('button', { class: 'btn secondary', type: 'button' }, site.grid.close);
  close.addEventListener('click', () => dialog!.close());
  dialog.setAttribute('aria-labelledby', 'enlarge-title');
  dialog.append(h('div', { class: 'dialog-head' }, heading, close), toCanvas(image, title));
  dialog.showModal();
  close.focus();
}

/** Table of rows (Original / Fixed) × columns (views). Each cell enlarges on click. */
export function renderGrid(container: HTMLElement, rows: GridRow[]): void {
  clear(container);
  const head = h(
    'tr',
    {},
    h('th', { scope: 'col' }, h('span', { class: 'visually-hidden' }, site.grid.heading)),
    GRID_VIEWS.map((v) => h('th', { scope: 'col' }, viewLabel(v))),
  );
  const body = rows.map((row) =>
    h(
      'tr',
      {},
      h('th', { scope: 'row' }, row.label),
      row.views.map((img, i) => {
        const title = fmt(site.grid.enlarge, { row: row.label, view: viewLabel(GRID_VIEWS[i]!) });
        const btn = h('button', { type: 'button', class: 'cell-button', 'aria-label': title }, toCanvas(img));
        btn.addEventListener('click', () => enlarge(img, title.replace(/^[^:]*:\s*/, '')));
        return h('td', {}, btn);
      }),
    ),
  );
  container.append(
    h(
      'div',
      { class: 'grid-wrap' },
      h('table', { class: 'sim-grid' }, h('thead', {}, head), h('tbody', {}, body)),
    ),
    h('p', { class: 'footnote' }, site.grid.tritanNote),
  );
}
