import { writeFile } from 'node:fs/promises';
import { basename, extname } from 'node:path';
import {
  assignColors,
  getPalette,
  mappingToRgb,
  parseRgb,
  recolorSvg,
  planRasterFix,
  applyRasterFix,
  notice,
  type ColormapReport,
  type RasterMode,
  snippet,
  SNIPPET_LANGS,
  toHex,
  type Assignment,
  type GreyMode,
  type Notice,
  type SnippetLang,
  type Strategy,
} from '@cbfix/core';
import { analyze, resolveBackground, type Analysis } from '../analyze.ts';
import { derivedPath, exists, writeRaster } from '../io.ts';
import { expandInputs, label, reportText, swatch } from '../format.ts';
import { planPdf, printPdfFix, writePdf, type PdfRun } from '../pdf.ts';

export interface FixCliOptions {
  output?: string;
  outdir?: string;
  inPlace?: boolean;
  palette?: string;
  colormap?: string;
  mode: string;
  map: string[];
  preserve?: string;
  strategy: Strategy;
  report?: string;
  snippet?: string;
  background?: string;
  grey: GreyMode;
  warn: string;
  fail: string;
  severity: string;
  force?: boolean;
}

/** Collect repeated `--map "#src=#dst"` options. */
export function collectMap(value: string, previous: string[] = []): string[] {
  return [
    ...previous,
    ...value
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  ];
}

export function parseOverrides(pairs: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const pair of pairs) {
    const [src, dst, extra] = pair.split('=');
    if (!src || !dst || extra !== undefined)
      throw new Error(`--map expects "#source=#target", got "${pair}"`);
    out[toHex(parseRgb(src.trim()))] = toHex(parseRgb(dst.trim()));
  }
  return out;
}

export interface FixResult {
  input: string;
  output: string;
  /** False when nothing was written (e.g. a photo in auto mode, or an already-safe colour scale). */
  written: boolean;
  kind: string;
  mode: string;
  assignment?: Assignment;
  colormap?: { from: string; to: string; before: ColormapReport; after: ColormapReport } | null;
  unexplained?: number;
  pdf?: PdfRun;
  notes: Notice[];
  warnings: Notice[];
}

function outputPath(input: string, opts: FixCliOptions, count: number): string {
  if (opts.inPlace) return input;
  if (opts.output) {
    if (count > 1) throw new Error('-o/--output works with one input; use --outdir for several');
    return opts.output;
  }
  return derivedPath(input, '_cbsafe', { outdir: opts.outdir });
}

export async function fixFile(input: string, opts: FixCliOptions, count = 1): Promise<FixResult> {
  const out = outputPath(input, opts, count);
  if (input.toLowerCase().endsWith('.pdf')) return fixPdfFile(input, out, opts);
  const a: Analysis = await analyze(input);
  if (out === input && !opts.inPlace)
    throw new Error(`${input}: refusing to overwrite the input (use --in-place)`);
  if (!opts.force && !opts.inPlace && (await exists(out)) && out !== input) {
    // Overwriting a previous cbfix output is expected; anything else needs --force.
    if (!basename(out).includes('_cbsafe')) throw new Error(`${out} exists (use --force to overwrite)`);
  }
  if (opts.palette) getPalette(opts.palette); // validate early

  const preserve = opts.preserve
    ? opts.preserve
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    : [];
  const assignOptions = {
    palette: opts.palette,
    strategy: opts.strategy,
    overrides: parseOverrides(opts.map),
    preserve,
    background: resolveBackground(opts.background, a.background),
    grey: opts.grey,
    warn: Number(opts.warn),
    fail: Number(opts.fail),
    severity: Number(opts.severity),
  };

  if (a.kind === 'svg') {
    if (extname(out).toLowerCase() !== '.svg') throw new Error(`${out}: SVG input must be written as .svg`);
    if (opts.mode !== 'auto' && opts.mode !== 'categorical') {
      throw new Error(`${input}: --mode ${opts.mode} applies to raster images only`);
    }
    const assignment = assignColors(a.sources, assignOptions);
    const { svg } = recolorSvg(a.svg, mappingToRgb(assignment.mapping), a.extraction.occurrences);
    await writeFile(out, svg);
    return {
      input,
      output: out,
      written: true,
      kind: 'svg',
      mode: 'categorical',
      assignment,
      notes: a.notes,
      warnings: assignment.warnings,
    };
  }

  const plan = planRasterFix(a.core, {
    ...assignOptions,
    mode: opts.mode as RasterMode,
    colormap: opts.colormap,
  });
  const base = {
    input,
    output: out,
    kind: 'raster',
    mode: plan.mode,
    assignment: plan.assignment ?? undefined,
    colormap: plan.colormap,
    notes: a.notes,
    warnings: plan.notices,
  };
  if (plan.mode === 'none') return { ...base, written: false };
  const format = a.raster.meta.format;
  const extOk = { png: ['.png'], jpeg: ['.jpg', '.jpeg'], tiff: ['.tif', '.tiff'], webp: ['.webp'] }[format];
  if (!extOk.includes(extname(out).toLowerCase())) {
    throw new Error(`${out}: output must use the input's format (${extOk.join(' or ')})`);
  }
  const r = applyRasterFix(a.raster.image, a.core, plan);
  await writeRaster(out, r.image, a.raster.meta);
  if (format === 'jpeg') {
    plan.notices.push(
      notice(
        'jpeg-lossy',
        {},
        'JPEG is lossy: re-saving adds a little compression noise. Use PNG or SVG for publication if you can.',
      ),
    );
  }
  return { ...base, written: true, unexplained: r.unexplained };
}

/** Notices that explain what was done rather than warn about a problem. */
const INFO_CODES = new Set(['colormap-detected', 'colormap-already-safe', 'palette-upgraded']);

async function fixPdfFile(input: string, out: string, opts: FixCliOptions): Promise<FixResult> {
  if (out === input && !opts.inPlace)
    throw new Error(`${input}: refusing to overwrite the input (use --in-place)`);
  if (extname(out).toLowerCase() !== '.pdf') throw new Error(`${out}: PDF input must be written as .pdf`);
  const run = await planPdf(input, {
    palette: opts.palette,
    strategy: opts.strategy,
    overrides: parseOverrides(opts.map),
    preserve: opts.preserve
      ? opts.preserve
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      : [],
    ...(opts.background && opts.background !== 'auto' ? { background: parseRgb(opts.background) } : {}),
    grey: opts.grey,
    warn: Number(opts.warn),
    fail: Number(opts.fail),
    severity: Number(opts.severity),
    colormap: opts.colormap,
  });
  await writePdf(out, await run.apply());
  return {
    input,
    output: out,
    written: true,
    kind: 'pdf',
    mode: run.plan.scope === 'document' ? 'whole paper' : 'per page',
    assignment: run.plan.assignment ?? undefined,
    notes: run.notes,
    warnings: run.plan.notices,
    pdf: run,
  };
}

function printColormapReport(title: string, rep: ColormapReport): void {
  console.log(`  ${title} "${rep.name}": ${label(rep.verdict)}`);
  for (const f of rep.findings) console.log(`    ${label(f.level)} ${f.message}`);
}

function printResult(r: FixResult): void {
  if (r.pdf) {
    printPdfFix(r.pdf, r.output);
    return;
  }
  const as = r.assignment;
  console.log(r.written ? `\n${r.input} → ${r.output}  (${r.mode})` : `\n${r.input}: not changed`);
  if (r.colormap) {
    printColormapReport('Before:', r.colormap.before);
    printColormapReport('After: ', r.colormap.after);
  }
  if (as) {
    const palette = getPalette(as.paletteId);
    console.log(`  Palette: ${palette.name}   Strategy: ${as.strategy}`);
    for (const e of as.entries) {
      const why = e.reason === 'preserved' ? '(kept)' : e.reason === 'override' ? '(your choice)' : '';
      if (e.reason === 'preserved' && e.neutral) continue;
      console.log(`    ${swatch(e.source)}${e.source}  →  ${swatch(e.target)}${e.target} ${why}`);
    }
    const kept = as.entries.filter((e) => e.reason === 'preserved' && e.neutral).length;
    if (kept) console.log(`    (${kept} neutral colour${kept > 1 ? 's' : ''} kept: black, white, greys)`);
    console.log(`  Before: ${label(as.before.verdict)}   After: ${label(as.after.verdict)}`);
    if (as.after.findings.length) console.log(reportText(as.after, '  '));
  }
  for (const w of r.warnings) console.log(`  ${INFO_CODES.has(w.code) ? 'Note' : 'Warning'}: ${w.message}`);
  for (const n of r.notes) console.log(`  Note: ${n.message}`);
}

export async function fixCommand(inputs: string[], opts: FixCliOptions): Promise<void> {
  if (opts.snippet && !SNIPPET_LANGS.some((l) => l.id === opts.snippet)) {
    throw new Error(`--snippet must be one of ${SNIPPET_LANGS.map((l) => l.id).join(', ')}`);
  }
  const files = await expandInputs(inputs);
  const results: FixResult[] = [];
  const failed: { input: string; reason: string }[] = [];
  for (const f of files) {
    try {
      const r = await fixFile(f, opts, files.length);
      results.push(r);
      printResult(r);
    } catch (e) {
      // In a batch, report the problem and carry on with the other files.
      if (files.length === 1) throw e;
      const reason = e instanceof Error ? e.message : String(e);
      failed.push({ input: f, reason });
      console.log(`\n${f}: skipped\n  ${reason}`);
      process.exitCode = 1;
    }
  }
  if (opts.report) {
    const data = results.map((r) => ({
      input: r.input,
      output: r.written ? r.output : null,
      mode: r.mode,
      pages: r.pdf?.plan.pageReports,
      verdictBefore: r.pdf?.plan.verdictBefore,
      verdictAfter: r.pdf?.plan.verdictAfter,
      colormap: r.colormap,
      unexplained: r.unexplained,
      palette: r.assignment?.paletteId,
      mapping: r.assignment?.mapping,
      entries: r.assignment?.entries,
      before: r.assignment?.before,
      after: r.assignment?.after,
      warnings: r.warnings,
      notes: r.notes,
    }));
    await writeFile(opts.report, JSON.stringify(data.length === 1 ? data[0] : data, null, 2));
    console.log(`\nWrote report ${opts.report}`);
  }
  if (opts.snippet) {
    const first = results.find((r) => r.assignment || r.colormap);
    if (first?.colormap) {
      console.log(`\n${snippet(opts.snippet as SnippetLang, { colormap: first.colormap.to })}`);
    } else if (first?.assignment) {
      const colors = first.assignment.entries
        .filter((e) => e.reason !== 'preserved')
        .map((e) => e.target.toUpperCase());
      console.log(
        `\n${snippet(opts.snippet as SnippetLang, { colors, paletteName: getPalette(first.assignment.paletteId).name })}`,
      );
    }
  }
  if (files.length > 1) {
    console.log('\nSummary');
    for (const r of results) {
      const v =
        r.pdf?.plan.verdictAfter ?? r.assignment?.after.verdict ?? r.colormap?.after.verdict ?? 'pass';
      const target = r.written ? `→ ${basename(r.output)}` : '(not changed)';
      console.log(`  ${label(v)}  ${basename(r.input).padEnd(40)} ${target}`);
    }
    for (const f of failed) console.log(`  ${label('fail')}  ${basename(f.input).padEnd(40)} (skipped)`);
  }
}
