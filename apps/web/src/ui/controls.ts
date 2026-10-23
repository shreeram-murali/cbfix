import { site, paletteNotes } from 'virtual:cbfix-content';
import { PALETTES, COLORMAPS, type GreyMode, type Strategy } from '@cbfix/core';
import { h, clear, uid, trustedHtml } from '../dom.ts';
import type { FixMode } from '../worker-protocol.ts';

export interface ControlValues {
  palette: string; // '' = automatic
  strategy: Strategy;
  grey: GreyMode;
  severity: number;
  mode: FixMode;
  colormap: string; // '' = automatic
}

export function renderControls(
  container: HTMLElement,
  values: ControlValues,
  opts: { raster: boolean; pdf?: boolean; usedPalette?: string; activeMode?: string },
  onChange: (next: ControlValues) => void,
): void {
  clear(container);
  const field = (label: string, control: HTMLElement, extra?: HTMLElement | null) => {
    const id = uid('ctl');
    control.id = id;
    return h('div', {}, h('label', { for: id }, label), control, extra ?? null);
  };
  const select = (options: [string, string][], value: string, key: keyof ControlValues) => {
    const el = h(
      'select',
      {},
      options.map(([v, l]) => h('option', { value: v }, l)),
    );
    el.value = value;
    el.addEventListener('change', () => onChange({ ...values, [key]: el.value }));
    return el;
  };

  const paletteSelect = select(
    [
      ['', site.controls.paletteAuto],
      ...PALETTES.map((p): [string, string] => [p.id, `${p.name} (${p.colors.length})`]),
    ],
    values.palette,
    'palette',
  );
  const noteId = values.palette || opts.usedPalette || 'okabe-ito';
  const note = paletteNotes[noteId]
    ? trustedHtml('p', paletteNotes[noteId], { class: 'palette-note' })
    : null;

  const strategySelect = select(
    [
      ['similar', site.controls.strategySimilar],
      ['frequency', site.controls.strategyFrequency],
      ['order', site.controls.strategyOrder],
    ],
    values.strategy,
    'strategy',
  );

  const severity = h('input', {
    type: 'range',
    min: '0.1',
    max: '1',
    step: '0.1',
    value: String(values.severity),
  });
  const severityOut = h('output', {}, `${Math.round(values.severity * 100)}%`);
  severity.addEventListener(
    'input',
    () => (severityOut.textContent = `${Math.round(Number(severity.value) * 100)}%`),
  );
  severity.addEventListener('change', () => onChange({ ...values, severity: Number(severity.value) }));

  const greyId = uid('grey');
  const grey = h('input', { type: 'checkbox', id: greyId, checked: values.grey === 'strict' });
  grey.addEventListener('change', () => onChange({ ...values, grey: grey.checked ? 'strict' : 'advisory' }));

  const fields: HTMLElement[] = [];
  if (opts.raster) {
    fields.push(
      field(
        site.controls.mode,
        select(
          [
            ['auto', site.controls.modeAuto],
            ['categorical', site.controls.modeCategorical],
            ['continuous', site.controls.modeContinuous],
            ['daltonize', site.controls.modeDaltonize],
            ['swap-rg', site.controls.modeSwapRg],
          ],
          values.mode,
          'mode',
        ),
      ),
    );
  }
  fields.push(
    field(site.controls.palette, paletteSelect, note),
    field(site.controls.strategy, strategySelect),
  );
  if (opts.raster) {
    fields.push(
      field(
        site.controls.colormap,
        select(
          [
            ['', site.controls.modeAuto],
            ...COLORMAPS.filter((m) => m.role === 'target').map((m): [string, string] => [m.id, m.name]),
          ],
          values.colormap,
          'colormap',
        ),
      ),
    );
  }
  fields.push(
    field(site.controls.severity, severity, severityOut),
    h('label', { class: 'checkbox', for: greyId }, grey, site.controls.greyStrict),
  );
  container.append(h('div', { class: 'controls' }, fields));
}
