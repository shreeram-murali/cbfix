import { site } from 'virtual:cbfix-content';
import { getPalette, type Assignment } from '@cbfix/core';
import { h, clear, uid } from '../dom.ts';
import { fmt } from '../content-schema.ts';
import { swatchEl } from './report.ts';
import type { SourceInfo } from '../worker-protocol.ts';

/** Per-colour user choice: a target hex, or 'keep' to leave it unchanged. Absent = suggested. */
export type Overrides = Record<string, string>;

export function renderColours(
  container: HTMLElement,
  colors: SourceInfo[],
  assignment: Assignment,
  overrides: Overrides,
  onChange: (next: Overrides) => void,
): void {
  clear(container);
  const palette = getPalette(assignment.paletteId);
  const target = new Map(assignment.entries.map((e) => [e.source, e]));
  const chromatic = colors.filter((c) => !c.neutral);
  const neutrals = colors.filter((c) => c.neutral);

  container.append(h('p', {}, site.colours.intro));
  if (!chromatic.length) container.append(h('p', {}, site.colours.none));

  const list = h('ul', { class: 'colour-list' });
  chromatic.forEach((c) => {
    const entry = target.get(c.hex);
    const current = overrides[c.hex];
    const targetHex = entry?.target ?? c.hex;
    const selectId = uid('repl');
    const select = h('select', { id: selectId });
    // While the user has overridden this colour the automatic choice isn't known, so don't name it.
    const autoLabel = current ? site.colours.automatic : fmt(site.colours.suggested, { hex: targetHex });
    select.append(h('option', { value: '' }, autoLabel));
    for (const p of palette.colors) select.append(h('option', { value: p.toLowerCase() }, p));
    select.append(h('option', { value: 'keep' }, site.colours.keep));
    select.append(h('option', { value: 'custom' }, site.colours.custom));
    const isPaletteValue =
      current && (current === 'keep' || palette.colors.some((p) => p.toLowerCase() === current));
    select.value = current ? (isPaletteValue ? current : 'custom') : '';

    const picker = h('input', {
      type: 'color',
      value: current && current !== 'keep' ? current : targetHex,
      'aria-label': site.colours.custom,
      hidden: select.value !== 'custom',
    });
    select.addEventListener('change', () => {
      const next = { ...overrides };
      if (select.value === '') delete next[c.hex];
      else if (select.value === 'custom') {
        picker.hidden = false;
        picker.focus();
        return;
      } else next[c.hex] = select.value;
      onChange(next);
    });
    picker.addEventListener('change', () => onChange({ ...overrides, [c.hex]: picker.value.toLowerCase() }));

    const reason = current === 'keep' ? site.colours.keep : current ? site.colours.override : '';
    list.append(
      h(
        'li',
        { class: 'colour-row' },
        swatchEl(c.hex),
        h('span', { class: 'arrow', 'aria-hidden': 'true' }, '→'),
        swatchEl(targetHex),
        h(
          'span',
          {},
          h(
            'label',
            { for: selectId, class: 'visually-hidden' },
            fmt(site.colours.replacement, { hex: c.hex }),
          ),
          select,
          picker,
        ),
        h(
          'span',
          { class: 'meta' },
          h('code', {}, `${c.hex} → ${targetHex}`),
          h(
            'span',
            {},
            fmt(site.colours.share, { percent: (c.share * 100).toFixed(c.share < 0.01 ? 1 : 0) }),
          ),
          reason ? h('span', {}, `(${reason})`) : null,
        ),
      ),
    );
  });
  container.append(list);

  if (Object.keys(overrides).length) {
    const reset = h('button', { type: 'button', class: 'btn secondary' }, site.colours.resetOverrides);
    reset.addEventListener('click', () => onChange({}));
    container.append(h('p', {}, reset));
  }

  if (neutrals.length) {
    container.append(
      h(
        'details',
        {},
        h('summary', {}, fmt(site.colours.neutralsHeading, { count: neutrals.length })),
        h(
          'ul',
          { class: 'plain inline-swatches' },
          neutrals.map((n) => h('li', {}, swatchEl(n.hex, true), h('code', {}, n.hex))),
        ),
      ),
    );
  }
}
