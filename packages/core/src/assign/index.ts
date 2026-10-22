/**
 * Assign safe palette colours to a figure's source colours (PLAN.md §3.6).
 *
 * 1. Split sources into preserved (neutrals, explicit preserve list), user overrides, and the rest.
 * 2. Build palette candidates: drop neutral entries while neutrals are preserved; rank entries
 *    with low contrast against the background last (used only when needed).
 * 3. Choose an n-subset of candidates by the minimum pairwise ΔE00 over the graded views (also
 *    against fixed colours: overrides and preserved chromatic colours). Every subset comfortably
 *    above the warning threshold (or close to the best achievable) is acceptable, and the strategy
 *    picks among them (hue similarity, or palette order).
 * 4. Match sources to the subset: "similar" uses the Hungarian algorithm on an OKLCh
 *    lightness/hue cost; "frequency" gives the most-used colour the first palette slot; "order"
 *    follows the order of appearance.
 * 5. Re-run the check on the assigned colours and report it.
 */
import type { RGB } from '../color/types.ts';
import { rgbToLab } from '../color/lab.ts';
import { ciede2000 } from '../color/ciede2000.ts';
import { rgbToOklch } from '../color/oklab.ts';
import { contrastRatio } from '../color/srgb.ts';
import { parseRgb, toHex } from '../color/parse.ts';
import { simulateColor, type ViewType } from '../simulate/index.ts';
import { PALETTES, DEFAULT_PALETTE, getPalette, type CategoricalPalette } from '../palettes/categorical.ts';
import {
  checkColors,
  DEFAULT_THRESHOLDS,
  type CheckOptions,
  type CheckReport,
  type GreyMode,
} from '../check/index.ts';
import { hungarian } from './hungarian.ts';
import { notice, type Notice } from '../notice.ts';

export { hungarian } from './hungarian.ts';

/** OKLCh chroma below which a colour counts as neutral (black, white, greys). */
export const NEUTRAL_CHROMA = 0.03;

export function isNeutral(rgb: RGB, threshold = NEUTRAL_CHROMA): boolean {
  return rgbToOklch(rgb)[1] < threshold;
}

export type Strategy = 'similar' | 'frequency' | 'order';

export interface SourceColor {
  rgb: RGB;
  /** Usage (pixel share or occurrence count); used by "frequency" and for display. */
  weight?: number;
  label?: string;
}

export interface AssignOptions {
  /** Palette id. Omit to use Okabe–Ito, or a larger palette if the figure needs more colours. */
  palette?: string;
  strategy?: Strategy;
  /** User overrides: source colour → target colour (any CSS colour strings). Always win. */
  overrides?: Record<string, string>;
  /** Colours never recoloured (CSS colour strings), in addition to neutrals. */
  preserve?: string[];
  /** Keep neutral colours (black, white, greys) unchanged. Default true. */
  preserveNeutrals?: boolean;
  background?: RGB | null;
  severity?: number;
  grey?: GreyMode;
  warn?: number;
  fail?: number;
  lowContrast?: number;
}

export type EntryReason = 'palette' | 'override' | 'preserved' | 'unassigned';

export interface AssignmentEntry {
  source: string;
  target: string;
  reason: EntryReason;
  neutral: boolean;
  weight: number;
  label?: string;
}

export interface Assignment {
  paletteId: string;
  strategy: Strategy;
  entries: AssignmentEntry[];
  /** Only colours that change: source hex → target hex. */
  mapping: Record<string, string>;
  warnings: Notice[];
  /** Check of the recoloured (non-preserved) source colours before fixing. */
  before: CheckReport;
  /** Check of the same colours after fixing. */
  after: CheckReport;
}

const GRADED_BASE: ViewType[] = ['normal', 'protan', 'deutan', 'tritan'];

/**
 * Subsets whose worst pair is at least this × the warning threshold count as safe enough.
 * 1.2 × 10 = ΔE 12, about the closest pairs within Okabe–Ito itself (docs/palette-calibration.md).
 */
export const COMFORT_FACTOR = 1.2;

function combinations(count: number, k: number): number[][] {
  const out: number[][] = [];
  const cur: number[] = [];
  const rec = (start: number) => {
    if (cur.length === k) {
      out.push([...cur]);
      return;
    }
    for (let i = start; i <= count - (k - cur.length); i++) {
      cur.push(i);
      rec(i + 1);
      cur.pop();
    }
  };
  rec(0);
  return out;
}

/** Perceptual matching cost in OKLCh: lightness and (chroma-weighted) hue differences. */
export function similarityCost(a: RGB, b: RGB): number {
  const [La, Ca, ha] = rgbToOklch(a);
  const [Lb, Cb, hb] = rgbToOklch(b);
  let dh = Math.abs(ha - hb);
  if (dh > 180) dh = 360 - dh;
  const dH = 2 * Math.sqrt(Ca * Cb) * Math.sin(((dh / 2) * Math.PI) / 180);
  const dL = La - Lb;
  const dC = Ca - Cb;
  return dL * dL + 2 * dH * dH + 0.25 * dC * dC;
}

interface Candidate {
  rgb: RGB;
  hex: string;
  paletteIndex: number;
  lowContrast: boolean;
}

function buildCandidates(
  palette: CategoricalPalette,
  opts: { preserveNeutrals: boolean; background: RGB | null; lowContrast: number; exclude: RGB[] },
): Candidate[] {
  const out: Candidate[] = [];
  palette.colors.forEach((hex, paletteIndex) => {
    const rgb = parseRgb(hex);
    if (opts.preserveNeutrals && isNeutral(rgb)) return;
    // Don't offer colours already taken by overrides or preserved colours.
    if (opts.exclude.some((x) => ciede2000(rgbToLab(x), rgbToLab(rgb)) < 3)) return;
    const lowContrast = opts.background ? contrastRatio(rgb, opts.background) < opts.lowContrast : false;
    out.push({ rgb, hex: toHex(rgb), paletteIndex, lowContrast });
  });
  return out;
}

/** Pairwise min-over-views ΔE matrix for a list of colours. */
function deltaMatrix(colors: RGB[], views: ViewType[], severity: number): number[][] {
  const labs = views.map((v) => colors.map((c) => rgbToLab(simulateColor(c, v, severity))));
  return colors.map((_, i) =>
    colors.map((__, j) => {
      if (i === j) return Infinity;
      let min = Infinity;
      for (const l of labs) min = Math.min(min, ciede2000(l[i]!, l[j]!));
      return min;
    }),
  );
}

export function assignColors(sources: readonly SourceColor[], options: AssignOptions = {}): Assignment {
  const strategy = options.strategy ?? 'similar';
  const preserveNeutrals = options.preserveNeutrals ?? true;
  const background = options.background === undefined ? ([255, 255, 255] as RGB) : options.background;
  const severity = options.severity ?? 1;
  const lowContrast = options.lowContrast ?? DEFAULT_THRESHOLDS.lowContrast;
  const warnT = options.warn ?? DEFAULT_THRESHOLDS.warn;
  const views = options.grey === 'strict' ? [...GRADED_BASE, 'grey' as ViewType] : GRADED_BASE;
  const warnings: Notice[] = [];

  const preserveSet = new Set((options.preserve ?? []).map((c) => toHex(parseRgb(c))));
  const overrides = new Map<string, RGB>();
  for (const [src, dst] of Object.entries(options.overrides ?? {})) {
    overrides.set(toHex(parseRgb(src)), parseRgb(dst));
  }

  const entries: AssignmentEntry[] = sources.map((s) => {
    const hex = toHex(s.rgb);
    const neutral = isNeutral(s.rgb);
    const base = { source: hex, neutral, weight: s.weight ?? 1, label: s.label };
    const ov = overrides.get(hex);
    if (ov) return { ...base, target: toHex(ov), reason: 'override' as const };
    if (preserveSet.has(hex) || (preserveNeutrals && neutral)) {
      return { ...base, target: hex, reason: 'preserved' as const };
    }
    return { ...base, target: hex, reason: 'unassigned' as const };
  });

  const todo = entries.map((e, i) => i).filter((i) => entries[i]!.reason === 'unassigned');
  const fixed: RGB[] = entries
    .filter((e) => e.reason === 'override' || (e.reason === 'preserved' && !e.neutral))
    .map((e) => parseRgb(e.target));

  // Choose a palette.
  let palette: CategoricalPalette;
  const candOpts = { preserveNeutrals, background, lowContrast, exclude: fixed };
  if (options.palette) {
    palette = getPalette(options.palette);
  } else {
    palette = getPalette(DEFAULT_PALETTE);
    if (buildCandidates(palette, candOpts).length < todo.length) {
      const sizes = PALETTES.map((p) => ({ p, n: buildCandidates(p, candOpts).length }));
      // The smallest palette that fits; if none fits, the largest one.
      const bigger =
        sizes.filter((x) => x.n >= todo.length).sort((a, b) => a.n - b.n)[0] ??
        sizes.sort((a, b) => b.n - a.n)[0];
      if (bigger) {
        palette = bigger.p;
        warnings.push(
          notice(
            'palette-upgraded',
            { count: todo.length, from: getPalette(DEFAULT_PALETTE).name, to: palette.name },
            `The figure has ${todo.length} colours, more than ${getPalette(DEFAULT_PALETTE).name} offers; using ${palette.name}.`,
          ),
        );
      }
    }
  }
  const candidates = buildCandidates(palette, candOpts);

  // Sources that can't get a palette colour stay unchanged.
  let assignable = todo;
  if (todo.length > candidates.length) {
    const byWeight = [...todo].sort((a, b) => entries[b]!.weight - entries[a]!.weight);
    assignable = byWeight.slice(0, candidates.length).sort((a, b) => a - b);
    const left = todo.length - candidates.length;
    warnings.push(
      notice(
        'too-many-colours',
        { count: todo.length, palette: palette.name, available: candidates.length, left },
        `The figure has ${todo.length} colours but ${palette.name} has only ${candidates.length} usable colours. ` +
          `${left} of the least-used colour${left > 1 ? 's were' : ' was'} left unchanged. No palette keeps this many ` +
          'colours distinct for everyone: consider markers, line styles, direct labels, or splitting the figure.',
      ),
    );
  }

  const n = assignable.length;
  if (n > 0) {
    const all = [...candidates.map((c) => c.rgb), ...fixed];
    const D = deltaMatrix(all, views, severity);
    const fixedIdx = fixed.map((_, k) => candidates.length + k);
    const goodCount = candidates.filter((c) => !c.lowContrast).length;
    const maxLow = Math.max(0, n - goodCount);

    const scored = combinations(candidates.length, n)
      .filter((sub) => sub.filter((i) => candidates[i]!.lowContrast).length <= maxLow)
      .map((sub) => {
        let min = Infinity;
        for (let a = 0; a < sub.length; a++) {
          for (let b = a + 1; b < sub.length; b++) min = Math.min(min, D[sub[a]!]![sub[b]!]!);
          for (const f of fixedIdx) min = Math.min(min, D[sub[a]!]![f]!);
        }
        return { sub, score: min };
      });
    // Any subset comfortably above the warning threshold is "safe enough"; among those the strategy
    // (e.g. hue similarity) decides. Only when no subset is comfortable do we insist on near-best.
    const best = Math.max(...scored.map((s) => s.score));
    const tolerance = Math.max(1, 0.15 * (Number.isFinite(best) ? best : 100));
    const comfortable = warnT * COMFORT_FACTOR;
    const bar = Math.min(best - tolerance, comfortable);
    const acceptable = scored.filter((s) => s.score === best || (s.score >= bar && s.score >= warnT));

    const srcRgb = assignable.map((i) => sources[i]!.rgb);
    let chosen: number[];
    let assignmentOrder: number[]; // for each assignable source, index into chosen
    if (strategy === 'similar') {
      let bestCost = Infinity;
      chosen = acceptable[0]!.sub;
      assignmentOrder = [];
      for (const { sub } of acceptable) {
        const cost = srcRgb.map((s) => sub.map((ci) => similarityCost(s, candidates[ci]!.rgb)));
        const match = hungarian(cost);
        const total = match.reduce((acc, col, row) => acc + cost[row]![col]!, 0);
        if (total < bestCost - 1e-12) {
          bestCost = total;
          chosen = sub;
          assignmentOrder = match;
        }
      }
    } else {
      // Prefer the earliest palette entries among acceptable subsets.
      acceptable.sort((a, b) => a.sub.reduce((s, i) => s + i, 0) - b.sub.reduce((s, i) => s + i, 0));
      chosen = [...acceptable[0]!.sub].sort(
        (a, b) => candidates[a]!.paletteIndex - candidates[b]!.paletteIndex,
      );
      const ranked =
        strategy === 'frequency'
          ? assignable
              .map((_, k) => k)
              .sort((a, b) => entries[assignable[b]!]!.weight - entries[assignable[a]!]!.weight)
          : assignable.map((_, k) => k);
      assignmentOrder = new Array<number>(n);
      ranked.forEach((k, rank) => (assignmentOrder[k] = rank));
    }
    assignable.forEach((entryIdx, k) => {
      const cand = candidates[chosen[assignmentOrder[k]!]!]!;
      entries[entryIdx] = { ...entries[entryIdx]!, target: cand.hex, reason: 'palette' };
      if (cand.lowContrast) {
        warnings.push(
          notice(
            'low-contrast-used',
            { hex: cand.hex },
            `${cand.hex} has low contrast against the background; it was needed because the figure uses many colours. ` +
              'It works for filled areas but is hard to see as thin lines or small markers.',
          ),
        );
      }
    });
  }

  const checkOpts: CheckOptions = {
    background,
    severity,
    grey: options.grey,
    warn: options.warn,
    fail: options.fail,
    lowContrast,
  };
  const checked = entries.filter((e) => e.reason !== 'preserved');
  const before = checkColors(
    checked.map((e) => ({ rgb: parseRgb(e.source), share: e.weight, label: e.label })),
    checkOpts,
  );
  const after = checkColors(
    checked.map((e) => ({ rgb: parseRgb(e.target), share: e.weight, label: e.label })),
    checkOpts,
  );
  if (after.verdict === 'fail') {
    warnings.push(
      notice(
        'still-fails',
        {},
        'The fixed colours still fail the check; see the report. Markers or line styles may be needed.',
      ),
    );
  }

  const mapping: Record<string, string> = {};
  for (const e of entries) if (e.target !== e.source) mapping[e.source] = e.target;
  return { paletteId: palette.id, strategy, entries, mapping, warnings, before, after };
}

/** Convert an assignment's mapping to RGB values for the recolouring functions. */
export function mappingToRgb(mapping: Record<string, string>): Map<string, RGB> {
  return new Map(Object.entries(mapping).map(([k, v]) => [k, parseRgb(v)]));
}
