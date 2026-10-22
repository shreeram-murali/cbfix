/**
 * Find every colour in an SVG document, with its exact position in the source string, so it can
 * be replaced in place without touching any other byte (PLAN.md §3.4, §3.7).
 *
 * Colours are found in:
 *  - presentation attributes: fill, stroke, stop-color, flood-color, lighting-color, color
 *  - style="…" attributes
 *  - <style> elements (including CDATA sections and comments, which are skipped)
 * This is a small purpose-built scanner, not a full XML parser: it tracks tags, quoted attribute
 * values, comments, CDATA, processing instructions and DOCTYPE well enough for real-world SVG
 * from matplotlib, svglite/ggplot2, Inkscape, Illustrator, MATLAB and plotly.
 */
import type { RGB } from '../color/types.ts';
import { parseColor, toHex, type ParseResult } from '../color/parse.ts';
import { notice, type Notice } from '../notice.ts';

export const COLOR_PROPERTIES = new Set([
  'fill',
  'stroke',
  'stop-color',
  'flood-color',
  'lighting-color',
  'color',
]);

export type ColorRole = 'fill' | 'stroke' | 'text' | 'gradient' | 'other';
export type OccurrenceContext = 'attribute' | 'style-attribute' | 'style-element';

export interface SvgColorOccurrence {
  /** Offset of the colour token in the source string. */
  start: number;
  end: number;
  raw: string;
  parsed: ParseResult;
  property: string;
  context: OccurrenceContext;
  /** Element name (attributes) or CSS selector (style elements). */
  element: string;
  role: ColorRole;
}

export interface SvgColor {
  hex: string;
  rgb: RGB;
  /** Number of occurrences. */
  count: number;
  roles: ColorRole[];
  /** Index of the first occurrence (document order). */
  firstIndex: number;
}

export interface SvgExtraction {
  occurrences: SvgColorOccurrence[];
  /** Unique colours (by RGB), in order of first appearance. */
  colors: SvgColor[];
  /** Things the user should know, e.g. embedded raster images that won't be recoloured. */
  notes: Notice[];
}

const TEXT_ELEMENTS = new Set(['text', 'tspan', 'textpath']);
const TOKEN_RE = /(?:rgba?|hsla?)\([^()]*\)|#[0-9a-fA-F]{3,8}\b|[a-zA-Z]+/g;

function roleFor(property: string, element: string): ColorRole {
  if (property === 'stop-color') return 'gradient';
  if (property === 'stroke') return 'stroke';
  if (property === 'fill') {
    const el = element.toLowerCase();
    if (TEXT_ELEMENTS.has(el) || /(^|[\s>+~,.])text\b/.test(el)) return 'text';
    return 'fill';
  }
  return 'other';
}

/** Find the colour token inside a CSS/attribute value. `url(#x) red` yields the fallback `red`. */
function findColorInValue(
  value: string,
  base: number,
): { start: number; end: number; parsed: ParseResult } | null {
  // Skip url(...) references (gradients, patterns); a fallback colour may follow.
  const masked = value
    .replace(/url\([^)]*\)/gi, (m) => ' '.repeat(m.length))
    .replace(/!important/gi, (m) => ' '.repeat(m.length));
  TOKEN_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = TOKEN_RE.exec(masked))) {
    const parsed = parseColor(m[0]);
    if (parsed) return { start: base + m.index, end: base + m.index + m[0].length, parsed };
  }
  return null;
}

/** Replace CSS comments and CDATA markers with spaces so offsets are preserved. */
function blankCssNoise(css: string): string {
  return css
    .replace(/\/\*[\s\S]*?\*\//g, (m) => ' '.repeat(m.length))
    .replace(/<!\[CDATA\[|\]\]>/g, (m) => ' '.repeat(m.length));
}

function scanDeclarations(
  css: string,
  base: number,
  context: OccurrenceContext,
  elementOrNull: string | null,
  out: SvgColorOccurrence[],
  source: string,
): void {
  const clean = blankCssNoise(css);
  const re = /(^|[;{\s])([a-zA-Z-]+)\s*:\s*([^;{}]*)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(clean))) {
    const property = m[2]!.toLowerCase();
    if (!COLOR_PROPERTIES.has(property)) continue;
    const valueStart = m.index + m[0].length - m[3]!.length;
    const found = findColorInValue(m[3]!, base + valueStart);
    if (!found) continue;
    let element = elementOrNull;
    if (element === null) {
      // In a <style> element: the selector is the text before the nearest preceding "{".
      const brace = clean.lastIndexOf('{', m.index + 1);
      const prevClose = Math.max(clean.lastIndexOf('}', brace), -1);
      element = brace >= 0 ? clean.slice(prevClose + 1, brace).trim() : '';
    }
    out.push({
      start: found.start,
      end: found.end,
      raw: source.slice(found.start, found.end),
      parsed: found.parsed,
      property,
      context,
      element,
      role: roleFor(property, element),
    });
  }
}

/** Scan an SVG string for colour occurrences. */
export function scanSvgColors(svg: string): { occurrences: SvgColorOccurrence[]; images: number } {
  const out: SvgColorOccurrence[] = [];
  let images = 0;
  let i = 0;
  const n = svg.length;
  while (i < n) {
    const lt = svg.indexOf('<', i);
    if (lt < 0) break;
    if (svg.startsWith('<!--', lt)) {
      const end = svg.indexOf('-->', lt + 4);
      i = end < 0 ? n : end + 3;
      continue;
    }
    if (svg.startsWith('<![CDATA[', lt)) {
      const end = svg.indexOf(']]>', lt + 9);
      i = end < 0 ? n : end + 3;
      continue;
    }
    if (svg.startsWith('<?', lt)) {
      const end = svg.indexOf('?>', lt + 2);
      i = end < 0 ? n : end + 2;
      continue;
    }
    if (svg.startsWith('<!', lt)) {
      // DOCTYPE, possibly with an internal subset [...]
      let j = lt + 2;
      let depth = 0;
      while (j < n) {
        const c = svg[j];
        if (c === '[') depth++;
        else if (c === ']') depth--;
        else if (c === '>' && depth <= 0) break;
        j++;
      }
      i = j + 1;
      continue;
    }
    if (svg[lt + 1] === '/') {
      const end = svg.indexOf('>', lt);
      i = end < 0 ? n : end + 1;
      continue;
    }
    // Start tag
    const nameMatch = /^<([^\s/>]+)/.exec(svg.slice(lt, lt + 200));
    if (!nameMatch) {
      i = lt + 1;
      continue;
    }
    const tag = nameMatch[1]!;
    const local = tag.includes(':') ? tag.slice(tag.indexOf(':') + 1) : tag;
    const tagLower = local.toLowerCase();
    if (tagLower === 'image') images++;
    let j = lt + 1 + tag.length;
    let selfClosing = false;
    for (;;) {
      while (j < n && /\s/.test(svg[j]!)) j++;
      if (j >= n) break;
      if (svg[j] === '>') {
        j++;
        break;
      }
      if (svg[j] === '/' && svg[j + 1] === '>') {
        selfClosing = true;
        j += 2;
        break;
      }
      const attrMatch = /^[^\s=>/]+/.exec(svg.slice(j, j + 200));
      if (!attrMatch) {
        j++;
        continue;
      }
      const attr = attrMatch[0].toLowerCase();
      j += attrMatch[0].length;
      while (j < n && /\s/.test(svg[j]!)) j++;
      if (svg[j] !== '=') continue; // boolean attribute
      j++;
      while (j < n && /\s/.test(svg[j]!)) j++;
      let vStart: number;
      let vEnd: number;
      const q = svg[j];
      if (q === '"' || q === "'") {
        vStart = j + 1;
        vEnd = svg.indexOf(q, vStart);
        if (vEnd < 0) vEnd = n;
        j = vEnd + 1;
      } else {
        vStart = j;
        while (j < n && !/[\s>]/.test(svg[j]!)) j++;
        vEnd = j;
      }
      const value = svg.slice(vStart, vEnd);
      if (COLOR_PROPERTIES.has(attr)) {
        const found = findColorInValue(value, vStart);
        if (found) {
          out.push({
            start: found.start,
            end: found.end,
            raw: svg.slice(found.start, found.end),
            parsed: found.parsed,
            property: attr,
            context: 'attribute',
            element: local,
            role: roleFor(attr, local),
          });
        }
      } else if (attr === 'style') {
        scanDeclarations(value, vStart, 'style-attribute', local, out, svg);
      }
    }
    i = j;
    if (tagLower === 'style' && !selfClosing) {
      const close = svg.slice(i).search(/<\/(?:[\w-]+:)?style\s*>/i);
      const end = close < 0 ? n : i + close;
      scanDeclarations(svg.slice(i, end), i, 'style-element', null, out, svg);
      i = end;
    }
  }
  out.sort((a, b) => a.start - b.start);
  return { occurrences: out, images };
}

/** Extract unique colours from an SVG with usage counts and roles. */
export function extractSvgColors(svg: string): SvgExtraction {
  const { occurrences, images } = scanSvgColors(svg);
  const byHex = new Map<string, SvgColor>();
  occurrences.forEach((occ, idx) => {
    if (occ.parsed.kind !== 'color') return;
    const hex = toHex(occ.parsed.rgb);
    let c = byHex.get(hex);
    if (!c) {
      c = { hex, rgb: occ.parsed.rgb.map(Math.round) as RGB, count: 0, roles: [], firstIndex: idx };
      byHex.set(hex, c);
    }
    c.count++;
    if (!c.roles.includes(occ.role)) c.roles.push(occ.role);
  });
  const notes: Notice[] = [];
  if (images) {
    notes.push(
      notice(
        'embedded-images',
        { count: images },
        `The SVG contains ${images} embedded image${images > 1 ? 's' : ''} (e.g. a heatmap or colorbar). ` +
          'Colours inside embedded images are not changed; fix those in your plotting code or process them as PNG.',
      ),
    );
  }
  if (occurrences.some((o) => o.parsed.kind === 'keyword' && o.parsed.keyword === 'currentcolor')) {
    notes.push(
      notice(
        'current-color',
        {},
        'Some elements use currentColor; their colour comes from a "color" property elsewhere.',
      ),
    );
  }
  return { occurrences, colors: [...byHex.values()], notes };
}
