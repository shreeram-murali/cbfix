/**
 * Lossless SVG recolouring: replace colour tokens in place, keeping the original notation
 * (hex stays hex, case and alpha preserved). No other byte of the file changes.
 */
import type { RGB } from '../color/types.ts';
import { formatLike, toHex } from '../color/parse.ts';
import { scanSvgColors, type SvgColorOccurrence } from '../extract/svg.ts';

export interface SvgRecolorResult {
  svg: string;
  /** Number of colour tokens rewritten. */
  replaced: number;
}

/**
 * Apply a colour mapping (source "#rrggbb" → target RGB) to an SVG string.
 * `occurrences` can be passed to avoid rescanning.
 */
export function recolorSvg(
  svg: string,
  mapping: ReadonlyMap<string, RGB> | Record<string, RGB>,
  occurrences?: readonly SvgColorOccurrence[],
): SvgRecolorResult {
  const map = mapping instanceof Map ? mapping : new Map(Object.entries(mapping));
  const occs = occurrences ?? scanSvgColors(svg).occurrences;
  const parts: string[] = [];
  let last = 0;
  let replaced = 0;
  for (const occ of occs) {
    if (occ.parsed.kind !== 'color') continue;
    const target = map.get(toHex(occ.parsed.rgb));
    if (!target) continue;
    const text = formatLike(target, occ.parsed);
    if (text === occ.raw) continue;
    parts.push(svg.slice(last, occ.start), text);
    last = occ.end;
    replaced++;
  }
  parts.push(svg.slice(last));
  return { svg: parts.join(''), replaced };
}
