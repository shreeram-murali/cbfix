/**
 * Distinguishability check (PLAN.md §3.5).
 *
 * For every pair of colours and every view, compute CIEDE2000 between the *simulated* colours.
 * Normal, protan, deutan and tritan are graded (they can fail a figure); greyscale is advisory
 * unless `grey: 'strict'`. Each colour is also checked against the background, both by ΔE in
 * each view and by WCAG contrast ratio (thin lines need luminance contrast).
 *
 * Default thresholds come from docs/palette-calibration.md: Okabe–Ito's closest pair in any
 * graded view is ΔE 10.9, so warn = 10 lets it pass cleanly while still flagging close pairs.
 */
import type { RGB } from '../color/types.ts';
import { deltaE } from '../color/ciede2000.ts';
import { contrastRatio } from '../color/srgb.ts';
import { toHex } from '../color/parse.ts';
import { simulateColor, ALL_VIEWS, type ViewType } from '../simulate/index.ts';

export type GreyMode = 'advisory' | 'strict';
export type Level = 'info' | 'warn' | 'fail';
export type Verdict = 'pass' | 'warn' | 'fail';

export const DEFAULT_THRESHOLDS = {
  /** ΔE00 below this is a warning. */
  warn: 10,
  /** ΔE00 below this is a failure. */
  fail: 5,
  /** WCAG contrast ratio against the background below this gets a low-contrast warning. */
  lowContrast: 1.5,
} as const;

export interface CheckOptions {
  warn?: number;
  fail?: number;
  lowContrast?: number;
  grey?: GreyMode;
  /** CVD severity 0–1 for the simulated views. */
  severity?: number;
  /** Background colour; null skips background checks. */
  background?: RGB | null;
  views?: readonly ViewType[];
}

export interface CheckColor {
  rgb: RGB;
  /** Optional display label, e.g. a series name. */
  label?: string;
  /** Optional share of the figure (0–1), for display only. */
  share?: number;
}

export interface ViewDelta {
  view: ViewType;
  deltaE: number;
  level: Level;
}

export interface PairFinding {
  kind: 'pair';
  a: number;
  b: number;
  /** Views where the pair is below the warning threshold, worst first. */
  views: ViewDelta[];
  level: Level;
  /** True if the finding comes only from advisory views (greyscale). */
  advisory: boolean;
  message: string;
}

export interface BackgroundFinding {
  kind: 'background';
  a: number;
  views: ViewDelta[];
  level: Level;
  advisory: boolean;
  message: string;
}

export interface ContrastFinding {
  kind: 'contrast';
  a: number;
  ratio: number;
  level: Level;
  advisory: false;
  message: string;
}

export type Finding = PairFinding | BackgroundFinding | ContrastFinding;

export interface CheckReport {
  colors: { index: number; hex: string; label?: string; share?: number }[];
  background: string | null;
  thresholds: { warn: number; fail: number; lowContrast: number };
  greyMode: GreyMode;
  severity: number;
  views: ViewType[];
  /** Smallest pairwise ΔE in each view (null with fewer than two colours). */
  minDeltaE: Partial<Record<ViewType, number | null>>;
  findings: Finding[];
  verdict: Verdict;
}

export const VIEWER_NAMES: Record<ViewType, string> = {
  normal: 'typical colour vision',
  protan: 'protanopes',
  deutan: 'deuteranopes',
  tritan: 'tritanopes',
  grey: 'greyscale',
};

const LEVEL_RANK: Record<Level, number> = { info: 0, warn: 1, fail: 2 };

function joinWords(words: string[]): string {
  if (words.length <= 1) return words.join('');
  return `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`;
}

export function colorName(index: number, hex: string, label?: string): string {
  return label ? `Colour ${index + 1} "${label}" (${hex})` : `Colour ${index + 1} (${hex})`;
}

/** Run the check on a list of colours. Pure; deterministic. */
export function checkColors(colors: readonly CheckColor[], options: CheckOptions = {}): CheckReport {
  const warn = options.warn ?? DEFAULT_THRESHOLDS.warn;
  const fail = options.fail ?? DEFAULT_THRESHOLDS.fail;
  const lowContrast = options.lowContrast ?? DEFAULT_THRESHOLDS.lowContrast;
  const greyMode = options.grey ?? 'advisory';
  const severity = options.severity ?? 1;
  const views = [...(options.views ?? ALL_VIEWS)];
  const bg = options.background === undefined ? ([255, 255, 255] as RGB) : options.background;

  const isGraded = (v: ViewType) => v !== 'grey' || greyMode === 'strict';
  const levelFor = (d: number, v: ViewType): Level | null => {
    if (d >= warn) return null;
    if (!isGraded(v)) return 'info';
    return d < fail ? 'fail' : 'warn';
  };

  const sim = views.map((v) => colors.map((c) => simulateColor(c.rgb, v, severity)));
  const hexes = colors.map((c) => toHex(c.rgb));
  const names = colors.map((c, i) => colorName(i, hexes[i]!, c.label));
  const findings: Finding[] = [];
  const minDeltaE: Partial<Record<ViewType, number | null>> = {};
  views.forEach((v) => (minDeltaE[v] = null));

  const describe = (vd: ViewDelta[]) => {
    const worst = vd[0]!;
    const severityWord = worst.level === 'fail' ? 'nearly identical' : 'hard to tell apart';
    const who = joinWords(vd.map((x) => VIEWER_NAMES[x.view]));
    return { severityWord, who, de: worst.deltaE.toFixed(1) };
  };

  for (let i = 0; i < colors.length; i++) {
    for (let j = i + 1; j < colors.length; j++) {
      const graded: ViewDelta[] = [];
      const advisory: ViewDelta[] = [];
      views.forEach((v, vi) => {
        const d = deltaE(sim[vi]![i]!, sim[vi]![j]!);
        const prev = minDeltaE[v];
        if (prev === null || prev === undefined || d < prev) minDeltaE[v] = d;
        const level = levelFor(d, v);
        if (level) (level === 'info' ? advisory : graded).push({ view: v, deltaE: d, level });
      });
      for (const [vd, isAdvisory] of [
        [graded, false],
        [advisory, true],
      ] as const) {
        if (!vd.length) continue;
        vd.sort((x, y) => LEVEL_RANK[y.level] - LEVEL_RANK[x.level] || x.deltaE - y.deltaE);
        const { severityWord, who, de } = describe(vd);
        const message = isAdvisory
          ? `${names[i]} and ${names[j]} look alike in greyscale (ΔE ${de}).`
          : `${names[i]} and ${names[j]} are ${severityWord} for ${who} (ΔE ${de}).`;
        findings.push({
          kind: 'pair',
          a: i,
          b: j,
          views: vd,
          level: vd[0]!.level,
          advisory: isAdvisory,
          message,
        });
      }
    }
  }

  if (bg) {
    const bgSim = views.map((v) => simulateColor(bg, v, severity));
    for (let i = 0; i < colors.length; i++) {
      const graded: ViewDelta[] = [];
      views.forEach((v, vi) => {
        const d = deltaE(sim[vi]![i]!, bgSim[vi]!);
        const level = levelFor(d, v);
        if (level && level !== 'info') graded.push({ view: v, deltaE: d, level });
      });
      if (graded.length) {
        graded.sort((x, y) => LEVEL_RANK[y.level] - LEVEL_RANK[x.level] || x.deltaE - y.deltaE);
        const { who, de } = describe(graded);
        const word = graded[0]!.level === 'fail' ? 'nearly invisible against' : 'hard to tell apart';
        const message =
          graded[0]!.level === 'fail'
            ? `${names[i]} is ${word} the background for ${who} (ΔE ${de}).`
            : `${names[i]} is ${word} from the background for ${who} (ΔE ${de}).`;
        findings.push({
          kind: 'background',
          a: i,
          views: graded,
          level: graded[0]!.level,
          advisory: false,
          message,
        });
      }
      const ratio = contrastRatio(colors[i]!.rgb, bg);
      if (ratio < lowContrast) {
        findings.push({
          kind: 'contrast',
          a: i,
          ratio,
          level: 'warn',
          advisory: false,
          message: `${names[i]} has low contrast against the background (${ratio.toFixed(2)}:1). Fine for large filled areas, hard to see as thin lines or small markers.`,
        });
      }
    }
  }

  findings.sort((x, y) => LEVEL_RANK[y.level] - LEVEL_RANK[x.level]);
  const worst = findings.reduce<Level | null>(
    (acc, f) => (f.advisory ? acc : acc === null || LEVEL_RANK[f.level] > LEVEL_RANK[acc] ? f.level : acc),
    null,
  );
  const verdict: Verdict = worst === 'fail' ? 'fail' : worst === 'warn' ? 'warn' : 'pass';

  return {
    colors: colors.map((c, i) => ({ index: i, hex: hexes[i]!, label: c.label, share: c.share })),
    background: bg ? toHex(bg) : null,
    thresholds: { warn, fail, lowContrast },
    greyMode,
    severity,
    views,
    minDeltaE,
    findings,
    verdict,
  };
}

/** Plain-text rendering of a report (used by the CLI; the web app renders its own). */
export function formatReportText(report: CheckReport, opts: { title?: string } = {}): string {
  const lines: string[] = [];
  if (opts.title) lines.push(opts.title);
  lines.push(`Verdict: ${report.verdict.toUpperCase()}`);
  const graded = report.findings.filter((f) => !f.advisory);
  const advisory = report.findings.filter((f) => f.advisory);
  if (!graded.length) lines.push('  No problems: every pair stays distinguishable in every graded view.');
  for (const f of graded) lines.push(`  [${f.level.toUpperCase()}] ${f.message}`);
  if (advisory.length) {
    lines.push(
      '  Greyscale (advice only): if the figure may be printed in black and white, add markers, line styles or direct labels.',
    );
    for (const f of advisory) lines.push(`    - ${f.message}`);
  }
  return lines.join('\n');
}
