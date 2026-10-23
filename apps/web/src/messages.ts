/** Render core findings and notices with wording from content/site.json. */
import { site } from 'virtual:cbfix-content';
import type { CheckReport, ColormapFinding, Finding, Notice, ViewType } from '@cbfix/core';
import { fmt } from './content-schema.ts';

export const NOTICE_KEYS: Record<string, keyof typeof site.notices> = {
  'palette-upgraded': 'paletteUpgraded',
  'too-many-colours': 'tooManyColours',
  'low-contrast-used': 'lowContrastUsed',
  'still-fails': 'stillFails',
  'embedded-images': 'embeddedImages',
  'current-color': 'currentColor',
  'figure-photographic': 'figurePhotographic',
  'figure-mixed': 'figureMixed',
  'unexplained-pixels': 'unexplainedPixels',
  'not-recoloured': 'notRecoloured',
  'colormap-unknown': 'colormapUnknown',
  'colormap-not-found': 'colormapNotFound',
  'colormap-weak-match': 'colormapWeakMatch',
  'colormap-already-safe': 'colormapAlreadySafe',
  'colormap-detected': 'colormapDetected',
  'colormap-cyclic': 'colormapCyclic',
  'daltonize-limits': 'daltonizeLimits',
  'swap-rg-limits': 'swapRgLimits',
  'pdf-repaired': 'pdfRepaired',
  'pdf-shadings': 'pdfShadings',
  'pdf-unsupported-colours': 'pdfUnsupportedColours',
  'pdf-inline-images': 'pdfInlineImages',
  'pdf-images-skipped': 'pdfImagesSkipped',
  'pdf-text-colours': 'pdfTextColours',
  'pdf-per-page': 'pdfPerPage',
  'pdf-photos-kept': 'pdfPhotosKept',
};

export function noticeText(n: Notice): string {
  const key = NOTICE_KEYS[n.code];
  // Unknown codes fall back to core's English text rather than showing nothing.
  return key ? fmt(site.notices[key], n.params) : n.message;
}

function joinList(items: string[]): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} ${site.report.listAnd} ${items[items.length - 1]}`;
}

function viewers(views: { view: ViewType }[]): string {
  return joinList(views.map((v) => site.views[v.view]));
}

export function colourName(report: CheckReport, index: number): string {
  return fmt(site.report.colourName, { n: index + 1, hex: report.colors[index]!.hex });
}

/** Upper-case the first letter, since a colour name may start the sentence. */
const sentence = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function findingText(f: Finding, report: CheckReport): string {
  return sentence(findingBody(f, report));
}

function findingBody(f: Finding, report: CheckReport): string {
  const a = colourName(report, f.a);
  switch (f.kind) {
    case 'pair': {
      const b = colourName(report, f.b);
      const deltaE = f.views[0]!.deltaE.toFixed(1);
      if (f.advisory) return fmt(site.report.greyPair, { a, b, deltaE });
      const severity = f.level === 'fail' ? site.report.nearlyIdentical : site.report.hardToTell;
      return fmt(site.report.pairMessage, { a, b, severity, viewers: viewers(f.views), deltaE });
    }
    case 'background': {
      const deltaE = f.views[0]!.deltaE.toFixed(1);
      const tpl = f.level === 'fail' ? site.report.backgroundFail : site.report.backgroundWarn;
      return fmt(tpl, { a, viewers: viewers(f.views), deltaE });
    }
    case 'contrast':
      return fmt(site.report.contrastMessage, { a, ratio: f.ratio.toFixed(2) });
  }
}

export function colormapFindingText(f: ColormapFinding): string {
  if (f.code === 'colormap-confusable') {
    return fmt(site.report.colormapConfusable, {
      ...f.params,
      viewers: site.views[f.params.view as ViewType],
    });
  }
  return fmt(site.report.colormapLightness, f.params);
}
