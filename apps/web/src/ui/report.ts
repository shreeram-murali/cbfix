import { site } from 'virtual:cbfix-content';
import type { CheckReport, ColormapReport, Finding, Verdict } from '@cbfix/core';
import { h, clear } from '../dom.ts';
import { findingText, colormapFindingText } from '../messages.ts';
import { fmt } from '../content-schema.ts';

const GLYPH: Record<Verdict | 'info', string> = { pass: '✓', warn: '!', fail: '✕', info: 'i' };

/** Verdict badge: icon + word + colour, so meaning never depends on colour alone. */
export function badge(verdict: Verdict): HTMLElement {
  return h(
    'span',
    { class: `badge ${verdict}` },
    h('span', { 'aria-hidden': 'true' }, GLYPH[verdict]),
    site.report[verdict],
  );
}

export function swatchEl(hex: string, small = false): HTMLElement {
  return h('span', {
    class: `swatch${small ? ' small' : ''}`,
    style: `background:${hex}`,
    'aria-hidden': 'true',
  });
}

function findingRow(f: Finding, report: CheckReport): HTMLElement {
  const levelWord = f.level === 'fail' ? site.report.fail : f.level === 'warn' ? site.report.warn : '';
  const swatches = [swatchEl(report.colors[f.a]!.hex, true)];
  if (f.kind === 'pair') swatches.push(swatchEl(report.colors[f.b]!.hex, true));
  return h(
    'li',
    { class: 'finding' },
    levelWord ? h('span', { class: `level ${f.level}` }, levelWord) : null,
    h('span', {}, ...swatches),
    h('span', {}, findingText(f, report)),
  );
}

export function reportCard(title: string, report: CheckReport): HTMLElement {
  const graded = report.findings.filter((f) => !f.advisory);
  const advisory = report.findings.filter((f) => f.advisory);
  return h(
    'div',
    { class: 'report-card' },
    h('h3', {}, title, badge(report.verdict)),
    graded.length
      ? h(
          'ul',
          { class: 'plain' },
          graded.map((f) => findingRow(f, report)),
        )
      : h('p', {}, site.report.noProblems),
    advisory.length
      ? h(
          'div',
          { class: 'grey-section' },
          h('h4', {}, site.report.greyHeading),
          h('p', {}, site.report.greyAdvice),
          h(
            'ul',
            { class: 'plain' },
            advisory.map((f) => findingRow(f, report)),
          ),
        )
      : null,
  );
}

export function renderReports(container: HTMLElement, before: CheckReport, after: CheckReport | null): void {
  clear(container);
  container.append(
    h(
      'div',
      { class: 'report-columns' },
      reportCard(site.report.original, before),
      after ? reportCard(site.report.fixed, after) : null,
    ),
  );
}

function colormapCard(title: string, rep: ColormapReport): HTMLElement {
  return h(
    'div',
    { class: 'report-card' },
    h('h3', {}, title, badge(rep.verdict)),
    h('p', {}, h('strong', {}, fmt(site.report.colormapTitle, { name: rep.name }))),
    rep.findings.length
      ? h(
          'ul',
          { class: 'plain' },
          rep.findings.map((f) =>
            h(
              'li',
              { class: 'finding' },
              h(
                'span',
                { class: `level ${f.level}` },
                f.level === 'fail' ? site.report.fail : site.report.warn,
              ),
              h('span', {}, colormapFindingText(f)),
            ),
          ),
        )
      : h('p', {}, site.report.colormapOk),
  );
}

export function renderColormapReports(
  container: HTMLElement,
  before: ColormapReport,
  after: ColormapReport,
): void {
  clear(container);
  container.append(
    h(
      'div',
      { class: 'report-columns' },
      colormapCard(site.report.original, before),
      colormapCard(site.report.fixed, after),
    ),
  );
}
