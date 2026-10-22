import { site } from 'virtual:cbfix-content';
import type { RasterImage } from '@cbfix/core';
import { h, clear, uid } from '../dom.ts';
import { toCanvas } from '../load.ts';
import { GRID_VIEWS, viewLabel } from './grid.ts';

/**
 * Before/after slider: the fixed image is drawn over the original and clipped to the slider position.
 * A view selector compares in any simulation (e.g. what a deuteranope gains).
 */
export function renderCompare(container: HTMLElement, original: RasterImage[], fixed: RasterImage[]): void {
  clear(container);
  const viewId = uid('cmp-view');
  const rangeId = uid('cmp-range');
  const select = h(
    'select',
    { id: viewId },
    GRID_VIEWS.map((v, i) => h('option', { value: String(i) }, viewLabel(v))),
  );
  select.value = String(GRID_VIEWS.indexOf('deutan'));
  const range = h('input', {
    type: 'range',
    id: rangeId,
    class: 'compare-range',
    min: '0',
    max: '100',
    value: '50',
    'aria-valuetext': '50%',
  });
  const stage = h('div', { class: 'compare' });
  const divider = h('div', { class: 'compare-divider', 'aria-hidden': 'true' });

  function draw() {
    const i = Number(select.value);
    clear(stage);
    const bottom = toCanvas(original[i]!, `${site.grid.original}, ${viewLabel(GRID_VIEWS[i]!)}`);
    const top = toCanvas(fixed[i]!, `${site.grid.fixed}, ${viewLabel(GRID_VIEWS[i]!)}`);
    top.classList.add('compare-top-canvas');
    stage.append(bottom, top, divider);
    position();
  }
  function position() {
    const pct = Number(range.value);
    const top = stage.querySelector<HTMLCanvasElement>('.compare-top-canvas');
    // Fixed on the left of the divider, original on the right.
    if (top) top.style.clipPath = `inset(0 ${100 - pct}% 0 0)`;
    divider.style.left = `calc(${pct}% - 1px)`;
    range.setAttribute('aria-valuetext', `${pct}%`);
  }
  select.addEventListener('change', draw);
  range.addEventListener('input', position);

  container.append(
    h('h3', {}, site.grid.compare),
    h('div', { class: 'compare-controls' }, h('label', { for: viewId }, site.grid.compareView), select),
    stage,
    h('label', { for: rangeId, class: 'visually-hidden' }, site.grid.sliderLabel),
    range,
    h(
      'p',
      { class: 'footnote compare-legend' },
      h('span', {}, `← ${site.grid.fixed}`),
      h('span', {}, `${site.grid.original} →`),
    ),
  );
  draw();
}
