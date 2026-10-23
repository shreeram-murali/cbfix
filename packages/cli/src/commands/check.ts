import { basename } from 'node:path';
import {
  checkColors,
  checkColormap,
  isNeutral,
  parseRgb,
  type CheckReport,
  type ColormapReport,
  type GreyMode,
  type Notice,
} from '@cbfix/core';
import { analyze, resolveBackground } from '../analyze.ts';
import { expandInputs, label, reportText, swatch } from '../format.ts';
import { planPdf, printPdfCheck, type PdfRun } from '../pdf.ts';

export interface CheckCliOptions {
  json?: boolean;
  warn: string;
  fail: string;
  background?: string;
  grey: GreyMode;
  severity: string;
}

export interface FileCheck {
  input: string;
  kind: string;
  /** Overall result for this file. */
  verdict: 'pass' | 'warn' | 'fail';
  /** Distinct-colour report (charts). */
  report: CheckReport | null;
  /** Colour-scale report (heatmaps), when a known colormap was detected. */
  colormap: ColormapReport | null;
  notes: Notice[];
  /** PDF input: the per-page analysis. */
  pdf?: PdfRun;
}

export async function checkFile(input: string, opts: CheckCliOptions): Promise<FileCheck> {
  if (input.toLowerCase().endsWith('.pdf')) {
    const run = await planPdf(input, {
      warn: Number(opts.warn),
      fail: Number(opts.fail),
      grey: opts.grey,
      severity: Number(opts.severity),
      ...(opts.background && opts.background !== 'auto' ? { background: parseRgb(opts.background) } : {}),
    });
    return {
      input,
      kind: 'pdf',
      verdict: run.plan.verdictBefore,
      report: null,
      colormap: null,
      notes: [...run.notes, ...run.plan.notices],
      pdf: run,
    };
  }
  const a = await analyze(input);
  if (a.kind === 'raster' && a.core.classification.kind === 'continuous' && a.core.detection.best) {
    const colormap = checkColormap(a.core.detection.best.id, {
      fail: Number(opts.fail),
      severity: Number(opts.severity),
    });
    return { input, kind: a.kind, verdict: colormap.verdict, report: null, colormap, notes: a.notes };
  }
  if (a.kind === 'raster' && a.core.classification.kind === 'photographic') {
    // A photo can't be judged by distinct colours; say so instead of reporting "no problems".
    return { input, kind: a.kind, verdict: 'warn', report: null, colormap: null, notes: a.notes };
  }
  const colours = a.sources.filter((s) => !isNeutral(s.rgb));
  const total = colours.reduce((s, c) => s + (c.weight ?? 1), 0) || 1;
  const report = checkColors(
    colours.map((c) => ({ rgb: c.rgb, share: (c.weight ?? 1) / total })),
    {
      warn: Number(opts.warn),
      fail: Number(opts.fail),
      background: resolveBackground(opts.background, a.background),
      grey: opts.grey,
      severity: Number(opts.severity),
    },
  );
  return { input, kind: a.kind, verdict: report.verdict, report, colormap: null, notes: a.notes };
}

export async function checkCommand(inputs: string[], opts: CheckCliOptions): Promise<void> {
  const files = await expandInputs(inputs);
  const results: FileCheck[] = [];
  for (const f of files) results.push(await checkFile(f, opts));

  if (opts.json) {
    const json = results.map(({ pdf, ...r }) =>
      pdf ? { ...r, pages: pdf.plan.pageReports, scope: pdf.plan.scope } : r,
    );
    console.log(JSON.stringify(json.length === 1 ? json[0] : json, null, 2));
  } else {
    for (const r of results) {
      if (r.pdf) {
        printPdfCheck(r.pdf);
        continue;
      }
      console.log(`\n${label(r.verdict)}  ${r.input}`);
      if (r.report) {
        console.log(`  Colours: ${r.report.colors.map((c) => `${swatch(c.hex)}${c.hex}`).join('  ')}`);
        console.log(reportText(r.report));
      }
      if (r.colormap) {
        console.log(`  Colour scale: "${r.colormap.name}"`);
        for (const f of r.colormap.findings) console.log(`  ${label(f.level)} ${f.message}`);
        if (!r.colormap.findings.length)
          console.log('  No problems: the scale reads correctly with colour-vision deficiency.');
      }
      for (const n of r.notes) console.log(`  Note: ${n.message}`);
    }
    if (results.length > 1) {
      console.log('\nSummary');
      for (const r of results) {
        const problems = r.pdf
          ? r.pdf.plan.pageReports.reduce(
              (s, p) => s + p.before.findings.filter((f) => !f.advisory).length,
              0,
            )
          : r.report
            ? r.report.findings.filter((f) => !f.advisory).length
            : (r.colormap?.findings.length ?? 0);
        console.log(`  ${label(r.verdict)}  ${basename(r.input).padEnd(40)} ${problems} problem(s)`);
      }
    }
  }
  if (results.some((r) => r.verdict === 'fail')) process.exitCode = 1;
}
