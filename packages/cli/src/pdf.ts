/** PDF support for the CLI: check and fix whole papers. */
import { readFile, writeFile } from 'node:fs/promises';
import {
  analyzePdf,
  planPdfFix,
  applyPdfFix,
  getPalette,
  type PdfFixPlan,
  type Notice,
  type PdfFixOptions,
} from '@cbfix/core';
import { nodePdfCodec } from './pdf-codec.ts';
import { label, reportText, swatch } from './format.ts';

export interface PdfRun {
  input: string;
  plan: PdfFixPlan;
  notes: Notice[];
  pages: number;
}

export async function planPdf(
  input: string,
  options: PdfFixOptions,
): Promise<PdfRun & { apply: () => Promise<Uint8Array> }> {
  const bytes = new Uint8Array(await readFile(input));
  const a = await analyzePdf(bytes, nodePdfCodec);
  const plan = planPdfFix(a, options);
  return {
    input,
    plan,
    notes: a.notices,
    pages: a.pages.length,
    apply: async () => (await applyPdfFix(a, plan)).bytes,
  };
}

export function printPdfCheck(run: PdfRun): void {
  console.log(
    `\n${label(run.plan.verdictBefore)}  ${run.input}  (${run.pages} page${run.pages === 1 ? '' : 's'})`,
  );
  for (const r of run.plan.pageReports) {
    const hasColours = r.before.colors.length > 0;
    if (!hasColours && !r.images.length) continue;
    console.log(`  Page ${r.index + 1}: ${label(r.before.verdict)}`);
    if (hasColours) console.log(reportText(r.before, '  '));
    for (const img of r.images) {
      if (img.colormap) console.log(`    Image: colour scale "${img.colormap.from}"`);
    }
  }
  for (const n of [...run.notes, ...run.plan.notices]) console.log(`  Note: ${n.message}`);
}

export function printPdfFix(run: PdfRun, output: string): void {
  const { plan } = run;
  console.log(`\n${run.input} → ${output}`);
  const mapping = plan.scope === 'document' ? (plan.pageMappings[0] ?? {}) : {};
  if (plan.assignment)
    console.log(`  Palette: ${getPalette(plan.assignment.paletteId).name}, one mapping for the whole paper`);
  for (const [src, dst] of Object.entries(mapping))
    console.log(`    ${swatch(src)}${src}  →  ${swatch(dst)}${dst}`);
  for (const r of plan.pageReports) {
    const cm = r.images.filter((i) => i.colormap).map((i) => `${i.colormap!.from} → ${i.colormap!.to}`);
    if (!r.before.colors.length && !cm.length) continue;
    console.log(
      `  Page ${r.index + 1}: ${label(r.before.verdict)} → ${label(r.after.verdict)}${cm.length ? `   colour scales: ${[...new Set(cm)].join(', ')}` : ''}`,
    );
  }
  console.log(`  Overall: ${label(plan.verdictBefore)} → ${label(plan.verdictAfter)}`);
  for (const n of [...run.notes, ...plan.notices]) console.log(`  Note: ${n.message}`);
}

export async function writePdf(path: string, bytes: Uint8Array): Promise<void> {
  await writeFile(path, bytes);
}
