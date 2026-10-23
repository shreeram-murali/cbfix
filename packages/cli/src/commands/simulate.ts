import { readFile, writeFile } from 'node:fs/promises';
import { simulate, ALL_VIEWS, VIEW_LABELS, type ViewType, type RasterImage } from '@cbfix/core';
import { inputKind, readRaster, rasterizeSvg, writeRaster, derivedPath, type RasterMeta } from '../io.ts';
import { contactSheet } from '../contact-sheet.ts';

export interface SimulateOptions {
  type: string;
  severity: string;
  output?: string;
  density: string;
}

const TYPE_ALIASES: Record<string, ViewType | 'all'> = {
  protan: 'protan',
  protanopia: 'protan',
  deutan: 'deutan',
  deuteranopia: 'deutan',
  tritan: 'tritan',
  tritanopia: 'tritan',
  grey: 'grey',
  gray: 'grey',
  greyscale: 'grey',
  grayscale: 'grey',
  all: 'all',
};

export const TRITAN_NOTE =
  'Note: tritanopia simulation (Machado et al. 2009) is less well validated than protan/deutan.';

export async function loadForPreview(
  input: string,
  density: number,
): Promise<{ image: RasterImage; meta?: RasterMeta }> {
  if (inputKind(input) === 'pdf') {
    throw new Error('simulate needs a rendered image; for PDFs use the web app, or export the page as PNG');
  }
  if (inputKind(input) === 'svg')
    return { image: await rasterizeSvg(await readFile(input, 'utf8'), density) };
  return readRaster(input);
}

export async function simulateCommand(input: string, opts: SimulateOptions): Promise<void> {
  const type = TYPE_ALIASES[opts.type.toLowerCase()];
  if (!type) throw new Error(`Unknown --type "${opts.type}". Use protan, deutan, tritan, grey or all.`);
  const severity = Number(opts.severity);
  if (!(severity >= 0 && severity <= 1)) throw new Error('--severity must be between 0 and 1');
  const { image, meta } = await loadForPreview(input, Number(opts.density));

  if (type === 'all') {
    const images = ALL_VIEWS.map((v) => simulate(image, v, severity));
    const png = await contactSheet(
      [{ label: 'Original', images }],
      ALL_VIEWS.map((v) => VIEW_LABELS[v]),
      {
        footnote: TRITAN_NOTE,
      },
    );
    const out = opts.output ?? derivedPath(input, '_simulations', { ext: '.png' });
    await writeFile(out, png);
    console.log(`Wrote ${out}`);
    return;
  }

  const result = simulate(image, type, severity);
  const out = opts.output ?? derivedPath(input, `_${type}`, { ext: meta ? undefined : '.png' });
  const format = meta?.format ?? 'png';
  await writeRaster(out, result, { format, density: meta?.density, hasAlpha: meta?.hasAlpha ?? true });
  console.log(`Wrote ${out}`);
  if (type === 'tritan') console.log(TRITAN_NOTE);
}
