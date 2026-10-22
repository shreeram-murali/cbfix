import { basename } from 'node:path';
import { checkColors, isNeutral, type CheckReport, type GreyMode, type Notice } from '@cbfix/core';
import { analyze, resolveBackground } from '../analyze.ts';
import { expandInputs, label, reportText, swatch } from '../format.ts';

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
  report: CheckReport;
  notes: Notice[];
}

export async function checkFile(input: string, opts: CheckCliOptions): Promise<FileCheck> {
  const a = await analyze(input);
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
  return { input, kind: a.kind, report, notes: a.notes };
}

export async function checkCommand(inputs: string[], opts: CheckCliOptions): Promise<void> {
  const files = await expandInputs(inputs);
  const results: FileCheck[] = [];
  for (const f of files) results.push(await checkFile(f, opts));

  if (opts.json) {
    console.log(JSON.stringify(results.length === 1 ? results[0] : results, null, 2));
  } else {
    for (const r of results) {
      console.log(`\n${label(r.report.verdict)}  ${r.input}`);
      console.log(`  Colours: ${r.report.colors.map((c) => `${swatch(c.hex)}${c.hex}`).join('  ')}`);
      console.log(reportText(r.report));
      for (const n of r.notes) console.log(`  Note: ${n.message}`);
    }
    if (results.length > 1) {
      console.log('\nSummary');
      for (const r of results) {
        const problems = r.report.findings.filter((f) => !f.advisory).length;
        console.log(`  ${label(r.report.verdict)}  ${basename(r.input).padEnd(40)} ${problems} problem(s)`);
      }
    }
  }
  if (results.some((r) => r.report.verdict === 'fail')) process.exitCode = 1;
}
