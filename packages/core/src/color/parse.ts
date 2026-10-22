/**
 * Parse and serialise CSS colours (CSS Color Module Level 4 sRGB syntaxes):
 * #rgb #rgba #rrggbb #rrggbbaa, rgb()/rgba() (comma or space syntax, numbers or percentages),
 * hsl()/hsla(), the 148 named colours, and the keywords none / currentColor / transparent.
 *
 * The parse result remembers the original notation so a recoloured value can be written back
 * in the same style (hex stays hex, rgb() stays rgb(), upper-case hex stays upper-case).
 */
import type { RGB } from './types.ts';
import { NAMED_COLORS } from './named.ts';

export type ColorFormat = 'hex' | 'rgb' | 'hsl' | 'named';

export interface ParsedColor {
  kind: 'color';
  rgb: RGB;
  /** 0–1 */
  alpha: number;
  format: ColorFormat;
  /** Original text, trimmed. */
  raw: string;
  /** Formatting details used to write a replacement in the same style. */
  style: {
    hexDigits?: 3 | 4 | 6 | 8;
    upper?: boolean;
    /** rgb()/hsl(): legacy comma syntax vs modern space syntax. */
    commas?: boolean;
    /** rgb(): channels written as percentages. */
    percent?: boolean;
    /** Function name as written: rgb, rgba, hsl, hsla (case preserved). */
    fn?: string;
    /** Alpha exactly as written, if present (e.g. "0.5", "50%"). */
    alphaRaw?: string;
  };
}

export interface ColorKeyword {
  kind: 'keyword';
  keyword: 'none' | 'currentcolor' | 'transparent';
  raw: string;
}

export type ParseResult = ParsedColor | ColorKeyword;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

function parseHex(s: string): ParsedColor | null {
  const m = /^#([0-9a-f]{3,8})$/i.exec(s);
  if (!m) return null;
  const hex = m[1]!;
  const len = hex.length;
  if (len !== 3 && len !== 4 && len !== 6 && len !== 8) return null;
  const short = len <= 4;
  const ch = (i: number) =>
    short ? parseInt(hex[i]! + hex[i]!, 16) : parseInt(hex.slice(2 * i, 2 * i + 2), 16);
  const hasAlpha = len === 4 || len === 8;
  const letters = hex.replace(/[0-9]/g, '');
  return {
    kind: 'color',
    rgb: [ch(0), ch(1), ch(2)],
    alpha: hasAlpha ? ch(3) / 255 : 1,
    format: 'hex',
    raw: s,
    style: {
      hexDigits: len as 3 | 4 | 6 | 8,
      upper: letters.length > 0 && letters === letters.toUpperCase(),
    },
  };
}

/** Split function arguments; returns channel tokens, optional alpha token, and syntax style. */
function splitArgs(body: string): { parts: string[]; alpha?: string; commas: boolean } | null {
  const b = body.trim();
  if (b.includes(',')) {
    const parts = b.split(',').map((p) => p.trim());
    if (parts.length !== 3 && parts.length !== 4) return null;
    return { parts: parts.slice(0, 3), alpha: parts[3], commas: true };
  }
  const [main, alpha, ...rest] = b.split('/').map((p) => p.trim());
  if (rest.length || main === undefined) return null;
  const parts = main.split(/\s+/).filter(Boolean);
  if (parts.length !== 3) return null;
  if (alpha !== undefined && alpha === '') return null;
  return { parts, alpha, commas: false };
}

function parseNumber(token: string): number | null {
  if (!/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(token)) return null;
  return Number(token);
}

function parseAlpha(token: string | undefined): number | null {
  if (token === undefined) return 1;
  if (token.endsWith('%')) {
    const n = parseNumber(token.slice(0, -1));
    return n === null ? null : clamp(n / 100, 0, 1);
  }
  const n = parseNumber(token);
  return n === null ? null : clamp(n, 0, 1);
}

function parseRgbFn(fn: string, body: string, raw: string): ParsedColor | null {
  const args = splitArgs(body);
  if (!args) return null;
  const percent = args.parts.every((p) => p.endsWith('%'));
  // Mixed numbers/percentages are accepted (CSS Color 4); a replacement is written as numbers.
  const rgb: number[] = [];
  for (const p of args.parts) {
    const isPct = p.endsWith('%');
    const n = parseNumber(isPct ? p.slice(0, -1) : p);
    if (n === null) return null;
    rgb.push(clamp(isPct ? (n * 255) / 100 : n, 0, 255));
  }
  const alpha = parseAlpha(args.alpha);
  if (alpha === null) return null;
  return {
    kind: 'color',
    rgb: rgb as RGB,
    alpha,
    format: 'rgb',
    raw,
    style: { commas: args.commas, percent, fn, alphaRaw: args.alpha },
  };
}

function parseHue(token: string): number | null {
  const m = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(deg|rad|grad|turn)?$/i.exec(token);
  if (!m) return null;
  const n = Number(m[1]);
  switch ((m[2] ?? 'deg').toLowerCase()) {
    case 'rad':
      return (n * 180) / Math.PI;
    case 'grad':
      return n * 0.9;
    case 'turn':
      return n * 360;
    default:
      return n;
  }
}

/** HSL → sRGB 0–255 (CSS Color 4 algorithm). h in degrees, s and l in 0–1. */
export function hslToRgb(h: number, s: number, l: number): RGB {
  const hue = ((h % 360) + 360) % 360;
  const f = (n: number) => {
    const k = (n + hue / 30) % 12;
    const a = s * Math.min(l, 1 - l);
    return 255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)));
  };
  return [f(0), f(8), f(4)];
}

/** sRGB 0–255 → [h degrees, s 0–1, l 0–1]. */
export function rgbToHsl([r8, g8, b8]: RGB): [number, number, number] {
  const r = r8 / 255;
  const g = g8 / 255;
  const b = b8 / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  let h: number;
  if (max === r) h = ((g - b) / d) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  h *= 60;
  if (h < 0) h += 360;
  return [h, s, l];
}

function parseHslFn(fn: string, body: string, raw: string): ParsedColor | null {
  const args = splitArgs(body);
  if (!args) return null;
  const [hTok, sTok, lTok] = args.parts as [string, string, string];
  const h = parseHue(hTok);
  if (h === null || !sTok.endsWith('%') || !lTok.endsWith('%')) return null;
  const s = parseNumber(sTok.slice(0, -1));
  const l = parseNumber(lTok.slice(0, -1));
  if (s === null || l === null) return null;
  const alpha = parseAlpha(args.alpha);
  if (alpha === null) return null;
  return {
    kind: 'color',
    rgb: hslToRgb(h, clamp(s / 100, 0, 1), clamp(l / 100, 0, 1)),
    alpha,
    format: 'hsl',
    raw,
    style: { commas: args.commas, fn, alphaRaw: args.alpha },
  };
}

/** Parse a CSS colour value. Returns null if it isn't a colour cbfix understands. */
export function parseColor(input: string): ParseResult | null {
  const s = input.trim();
  if (!s) return null;
  if (s.startsWith('#')) return parseHex(s);
  const lower = s.toLowerCase();
  if (lower === 'none' || lower === 'currentcolor' || lower === 'transparent') {
    return { kind: 'keyword', keyword: lower, raw: s };
  }
  const fnMatch = /^(rgba?|hsla?)\(\s*([^()]*)\)$/i.exec(s);
  if (fnMatch) {
    const fn = fnMatch[1]!;
    return fn.toLowerCase().startsWith('rgb')
      ? parseRgbFn(fn, fnMatch[2]!, s)
      : parseHslFn(fn, fnMatch[2]!, s);
  }
  const named = NAMED_COLORS.get(lower);
  if (named) {
    const hex = parseHex(named)!;
    return { ...hex, format: 'named', raw: s, style: {} };
  }
  return null;
}

/** Parse and require an actual colour (not a keyword). Throws on failure. */
export function parseRgb(input: string): RGB {
  const p = parseColor(input);
  if (!p || p.kind !== 'color') throw new Error(`Not a colour: "${input}"`);
  return p.rgb;
}

const byte = (v: number) => Math.round(clamp(v, 0, 255));
const hex2 = (v: number) => byte(v).toString(16).padStart(2, '0');

/** sRGB 0–255 → "#rrggbb" (lower case). */
export function toHex(rgb: RGB): string {
  return `#${hex2(rgb[0])}${hex2(rgb[1])}${hex2(rgb[2])}`;
}

function trimNum(n: number, digits: number): string {
  return String(Number(n.toFixed(digits)));
}

/**
 * Write `rgb` in the same notation as `like`. Alpha from the original is kept unchanged, so
 * only the colour channels differ. Named colours become hex (a named equivalent rarely exists).
 */
export function formatLike(rgb: RGB, like: ParsedColor): string {
  const { style } = like;
  switch (like.format) {
    case 'hex': {
      const digits = style.hexDigits ?? 6;
      const a = Math.round(like.alpha * 255);
      const full = hex2(rgb[0]) + hex2(rgb[1]) + hex2(rgb[2]);
      let out: string;
      const canShort = full[0] === full[1] && full[2] === full[3] && full[4] === full[5];
      if (digits === 3 || digits === 4) {
        const alphaHex = hex2(a);
        const shortAlphaOk = alphaHex[0] === alphaHex[1];
        if (canShort && (digits === 3 || shortAlphaOk)) {
          out = full[0]! + full[2]! + full[4]! + (digits === 4 ? alphaHex[0]! : '');
        } else {
          out = full + (digits === 4 ? alphaHex : '');
        }
      } else {
        out = full + (digits === 8 ? hex2(a) : '');
      }
      return `#${style.upper ? out.toUpperCase() : out}`;
    }
    case 'rgb': {
      const fn = style.fn ?? 'rgb';
      const ch = style.percent
        ? rgb.map((v) => `${trimNum((byte(v) / 255) * 100, 1)}%`)
        : rgb.map((v) => String(byte(v)));
      if (style.commas) {
        return `${fn}(${ch.join(', ')}${style.alphaRaw !== undefined ? `, ${style.alphaRaw}` : ''})`;
      }
      return `${fn}(${ch.join(' ')}${style.alphaRaw !== undefined ? ` / ${style.alphaRaw}` : ''})`;
    }
    case 'hsl': {
      const fn = style.fn ?? 'hsl';
      const [h, s, l] = rgbToHsl([byte(rgb[0]), byte(rgb[1]), byte(rgb[2])]);
      const parts = [trimNum(h, 1), `${trimNum(s * 100, 1)}%`, `${trimNum(l * 100, 1)}%`];
      if (style.commas) {
        return `${fn}(${parts.join(', ')}${style.alphaRaw !== undefined ? `, ${style.alphaRaw}` : ''})`;
      }
      return `${fn}(${parts.join(' ')}${style.alphaRaw !== undefined ? ` / ${style.alphaRaw}` : ''})`;
    }
    case 'named':
      return toHex(rgb);
  }
}
