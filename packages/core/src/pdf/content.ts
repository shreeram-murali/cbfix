/**
 * Find and rewrite colours in PDF content streams (ISO 32000-1 §8.6.8, colour operators).
 *
 * Handles g/G (DeviceGray), rg/RG (DeviceRGB), k/K (DeviceCMYK) and sc/scn/SC/SCN in colour spaces
 * set with cs/CS (Device*, ICCBased with 1/3/4 components, CalRGB, CalGray). Patterns, shadings,
 * Indexed/Separation/DeviceN/Lab colours are left alone and counted. The graphics-state stack
 * (q/Q) is tracked so each colour knows whether it was used to paint shapes or only text.
 */
import type { RGB } from '../color/types.ts';
import { Lexer, type Token } from './objects.ts';

export type ColourSpaceKind = 'gray' | 'rgb' | 'cmyk' | 'other';

export interface ContentColourOp {
  /** Byte range of the operands and operator, e.g. "0.12 0.47 0.71 rg". */
  start: number;
  end: number;
  op: string;
  space: ColourSpaceKind;
  components: number[];
  /** sRGB 0–255 (CMYK converted naively). */
  rgb: RGB;
  target: 'fill' | 'stroke';
  /** How often this colour was used to paint shapes / images (graphics) or text. */
  uses: { graphics: number; text: number };
}

export interface ContentScan {
  ops: ContentColourOp[];
  /** Names used with the Do operator (XObjects), in order. */
  xobjects: string[];
  shadings: number;
  inlineImages: number;
  /** Colour operators in spaces we don't handle (Pattern, Indexed, Separation, Lab…). */
  unsupported: number;
}

/** CMYK (0–1) → sRGB 0–255, the naive device conversion (no ICC profile). */
export function cmykToRgb(c: number, m: number, y: number, k: number): RGB {
  return [255 * (1 - c) * (1 - k), 255 * (1 - m) * (1 - k), 255 * (1 - y) * (1 - k)];
}

/** sRGB 0–255 → CMYK 0–1, inverse of cmykToRgb with maximal black. */
export function rgbToCmyk([r, g, b]: RGB): [number, number, number, number] {
  const R = r / 255;
  const G = g / 255;
  const B = b / 255;
  const k = 1 - Math.max(R, G, B);
  if (k >= 1) return [0, 0, 0, 1];
  return [(1 - R - k) / (1 - k), (1 - G - k) / (1 - k), (1 - B - k) / (1 - k), k];
}

const N_COMPONENTS: Record<ColourSpaceKind, number> = { gray: 1, rgb: 3, cmyk: 4, other: -1 };

function toRgb(space: ColourSpaceKind, c: number[]): RGB {
  const clamp = (v: number) => Math.min(1, Math.max(0, v));
  if (space === 'gray') return [255 * clamp(c[0]!), 255 * clamp(c[0]!), 255 * clamp(c[0]!)];
  if (space === 'rgb') return [255 * clamp(c[0]!), 255 * clamp(c[1]!), 255 * clamp(c[2]!)];
  return cmykToRgb(clamp(c[0]!), clamp(c[1]!), clamp(c[2]!), clamp(c[3]!));
}

const FILL_PAINT = new Set(['f', 'F', 'f*']);
const STROKE_PAINT = new Set(['S', 's']);
const BOTH_PAINT = new Set(['B', 'B*', 'b', 'b*']);
const TEXT_SHOW = new Set(['Tj', 'TJ', "'", '"']);

interface ColourState {
  space: ColourSpaceKind;
  op: ContentColourOp | null;
}

/**
 * Scan a decoded content stream. `resolveSpace` maps a colour-space resource name (from cs/CS) to
 * its kind; device space names are handled directly.
 */
export function scanContent(bytes: Uint8Array, resolveSpace: (name: string) => ColourSpaceKind): ContentScan {
  const lx = new Lexer(bytes);
  const ops: ContentColourOp[] = [];
  const xobjects: string[] = [];
  let shadings = 0;
  let inlineImages = 0;
  let unsupported = 0;
  let operands: Token[] = [];
  const initial = (): { fill: ColourState; stroke: ColourState } => ({
    fill: { space: 'gray', op: null },
    stroke: { space: 'gray', op: null },
  });
  let state = initial();
  const stack: (typeof state)[] = [];
  let depth = 0; // nesting of [ ] and << >> inside operands

  const spaceOf = (n: string): ColourSpaceKind => {
    if (n === 'DeviceGray' || n === 'G' || n === 'CalGray') return 'gray';
    if (n === 'DeviceRGB' || n === 'RGB' || n === 'CalRGB') return 'rgb';
    if (n === 'DeviceCMYK' || n === 'CMYK') return 'cmyk';
    if (n === 'Pattern') return 'other';
    return resolveSpace(n);
  };

  const use = (s: ColourState, kind: 'graphics' | 'text') => {
    if (s.op) s.op.uses[kind]++;
  };

  for (;;) {
    const tok = lx.next();
    if (!tok) break;
    if (tok.k === 'punct') {
      if (tok.v === '[' || tok.v === '<<') depth++;
      else if (tok.v === ']' || tok.v === '>>') depth--;
      operands.push(tok);
      continue;
    }
    if (tok.k !== 'kw' || depth > 0) {
      operands.push(tok);
      continue;
    }
    const op = tok.v;
    const nums = operands.filter((t) => t.k === 'num') as Extract<Token, { k: 'num' }>[];
    const first = operands[0];
    const colourOp = (target: 'fill' | 'stroke', space: ColourSpaceKind) => {
      const n = N_COMPONENTS[space];
      const allNumeric = operands.length === nums.length;
      if (n < 0 || nums.length !== n || !allNumeric) {
        unsupported++;
        state[target] = { space, op: null };
        return;
      }
      const components = nums.map((t) => t.v);
      const rec: ContentColourOp = {
        start: first ? first.start : tok.start,
        end: tok.end,
        op,
        space,
        components,
        rgb: toRgb(space, components),
        target,
        uses: { graphics: 0, text: 0 },
      };
      ops.push(rec);
      state[target] = { space, op: rec };
    };
    switch (op) {
      case 'q':
        stack.push({ fill: { ...state.fill }, stroke: { ...state.stroke } });
        break;
      case 'Q':
        state = stack.pop() ?? initial();
        break;
      case 'g':
        colourOp('fill', 'gray');
        break;
      case 'G':
        colourOp('stroke', 'gray');
        break;
      case 'rg':
        colourOp('fill', 'rgb');
        break;
      case 'RG':
        colourOp('stroke', 'rgb');
        break;
      case 'k':
        colourOp('fill', 'cmyk');
        break;
      case 'K':
        colourOp('stroke', 'cmyk');
        break;
      case 'cs':
      case 'CS': {
        const nm = first?.k === 'name' ? first.v : '';
        state[op === 'cs' ? 'fill' : 'stroke'] = { space: spaceOf(nm), op: null };
        break;
      }
      case 'sc':
      case 'scn':
        colourOp('fill', state.fill.space);
        break;
      case 'SC':
      case 'SCN':
        colourOp('stroke', state.stroke.space);
        break;
      case 'sh':
        shadings++;
        break;
      case 'Do':
        if (first?.k === 'name') xobjects.push(first.v);
        // Forms (e.g. matplotlib markers) and image masks paint with the current colours.
        use(state.fill, 'graphics');
        use(state.stroke, 'graphics');
        break;
      case 'BI': {
        // Inline image: skip the dictionary, then the binary data between ID and EI.
        inlineImages++;
        const idTok = (() => {
          for (;;) {
            const t = lx.next();
            if (!t || (t.k === 'kw' && t.v === 'ID')) return t;
          }
        })();
        if (!idTok) break;
        let p = idTok.end + 1;
        while (p < bytes.length - 2) {
          if (
            (bytes[p] === 32 || bytes[p] === 10 || bytes[p] === 13) &&
            bytes[p + 1] === 69 &&
            bytes[p + 2] === 73 &&
            (p + 3 >= bytes.length || [32, 10, 13, 9].includes(bytes[p + 3]!))
          ) {
            break;
          }
          p++;
        }
        lx.pos = p + 3;
        break;
      }
      default:
        if (FILL_PAINT.has(op)) use(state.fill, 'graphics');
        else if (STROKE_PAINT.has(op)) use(state.stroke, 'graphics');
        else if (BOTH_PAINT.has(op)) {
          use(state.fill, 'graphics');
          use(state.stroke, 'graphics');
        } else if (TEXT_SHOW.has(op)) use(state.fill, 'text');
    }
    operands = [];
  }
  return { ops, xobjects, shadings, inlineImages, unsupported };
}

function num(v: number): string {
  const s = v.toFixed(4).replace(/\.?0+$/, '');
  return s === '-0' ? '0' : s;
}

/** Text for a colour operator with new RGB values, keeping the original colour space where possible. */
export function colourOpText(op: ContentColourOp, rgb: RGB): string {
  const [r, g, b] = rgb.map((v) => Math.min(1, Math.max(0, v / 255))) as RGB;
  const fill = op.target === 'fill';
  switch (op.space) {
    case 'rgb':
      return `${num(r)} ${num(g)} ${num(b)} ${op.op}`;
    case 'cmyk':
      return `${rgbToCmyk(rgb).map(num).join(' ')} ${op.op}`;
    case 'gray':
      // A grey replaced by a colour must switch to DeviceRGB (rg/RG resets the colour space).
      return op.op === 'g' || op.op === 'G' ? `${num(r)} ${num(g)} ${num(b)} ${fill ? 'rg' : 'RG'}` : '';
    default:
      return '';
  }
}

/** Rewrite colour operators. `mapFn` returns the new colour, or null to keep the operator. */
export function rewriteContent(
  bytes: Uint8Array,
  ops: readonly ContentColourOp[],
  mapFn: (op: ContentColourOp) => RGB | null,
): { bytes: Uint8Array; changed: number } {
  const pieces: Uint8Array[] = [];
  let last = 0;
  let changed = 0;
  for (const op of [...ops].sort((a, b) => a.start - b.start)) {
    const target = mapFn(op);
    if (!target) continue;
    const text = colourOpText(op, target);
    if (!text) continue;
    pieces.push(bytes.subarray(last, op.start));
    const enc = new Uint8Array(text.length);
    for (let i = 0; i < text.length; i++) enc[i] = text.charCodeAt(i);
    pieces.push(enc);
    last = op.end;
    changed++;
  }
  pieces.push(bytes.subarray(last));
  const out = new Uint8Array(pieces.reduce((s, p) => s + p.length, 0));
  let o = 0;
  for (const p of pieces) {
    out.set(p, o);
    o += p.length;
  }
  return { bytes: out, changed };
}
