/** Terminal output helpers. */
import { stat } from 'node:fs/promises';
import * as fs from 'node:fs/promises';
import { parseRgb, type CheckReport, type Finding } from '@cbfix/core';

export function useColor(): boolean {
  if (process.env.NO_COLOR) return false;
  if (process.env.FORCE_COLOR) return true;
  return Boolean(process.stdout.isTTY);
}

export function swatch(hex: string): string {
  if (!useColor()) return '';
  const [r, g, b] = parseRgb(hex).map(Math.round);
  return `\x1b[48;2;${r};${g};${b}m   \x1b[0m `;
}

const STYLE = {
  pass: ['\x1b[1;32m', 'PASS'],
  warn: ['\x1b[1;33m', 'WARN'],
  fail: ['\x1b[1;31m', 'FAIL'],
  info: ['\x1b[2m', 'NOTE'],
} as const;

/** Verdict/level label. Always includes the word, never colour alone. */
export function label(level: keyof typeof STYLE): string {
  const [code, word] = STYLE[level];
  return useColor() ? `${code}${word}\x1b[0m` : word;
}

export function findingLine(f: Finding): string {
  return `  ${label(f.level)} ${f.message}`;
}

export function reportText(report: CheckReport, indent = ''): string {
  const lines: string[] = [];
  const graded = report.findings.filter((f) => !f.advisory);
  const advisory = report.findings.filter((f) => f.advisory);
  if (!graded.length) lines.push(`  No problems: all ${report.colors.length} colours stay distinguishable.`);
  for (const f of graded) lines.push(findingLine(f));
  if (advisory.length) {
    lines.push(
      '  Greyscale (advice only): if the figure may be printed in black and white, add markers, line styles or direct labels.',
    );
    for (const f of advisory) lines.push(`    ${f.message}`);
  }
  return lines.map((l) => indent + l).join('\n');
}

/** Expand inputs: shell globs are usually expanded already; this handles quoted globs on Node ≥ 22. */
export async function expandInputs(inputs: string[]): Promise<string[]> {
  const out: string[] = [];
  for (const input of inputs) {
    if (/[*?[]/.test(input) && 'glob' in fs) {
      const globFn = (fs as unknown as { glob: (p: string) => AsyncIterable<string> }).glob;
      for await (const match of globFn(input)) out.push(match);
    } else {
      try {
        await stat(input);
        out.push(input);
      } catch {
        throw new Error(`${input}: file not found`);
      }
    }
  }
  return out;
}
