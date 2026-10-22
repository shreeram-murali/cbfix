import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  scanSvgColors,
  extractSvgColors,
  recolorSvg,
  assignColors,
  mappingToRgb,
  parseRgb,
  type SvgColorOccurrence,
} from '../src/index.ts';

const fixture = (name: string) =>
  readFileSync(new URL(`../../../fixtures/svg/${name}.svg`, import.meta.url), 'utf8');

/** Replace each colour token by a placeholder, so two SVGs can be compared ignoring colours. */
function maskColors(svg: string, occs: readonly SvgColorOccurrence[]): string {
  let out = '';
  let last = 0;
  for (const o of occs) {
    if (o.parsed.kind !== 'color') continue;
    out += svg.slice(last, o.start) + '\u0000';
    last = o.end;
  }
  return out + svg.slice(last);
}

describe('SVG colour scanning', () => {
  it('finds attribute, style-attribute and <style> colours with exact positions', () => {
    const svg = `<?xml version="1.0"?>
<!DOCTYPE svg [ <!ENTITY x "y"> ]>
<svg xmlns="http://www.w3.org/2000/svg">
  <!-- fill="#ff0000" in a comment is ignored -->
  <style><![CDATA[ .a { fill: #00FF00; stroke:rgb(0, 0, 255) !important } /* stroke: red */ ]]></style>
  <rect fill='#123456' stroke="none" style="fill-opacity: .5; stroke: hsl(120, 100%, 25%)"/>
  <linearGradient><stop offset="0" stop-color="steelblue"/></linearGradient>
  <text fill="#333">hello fill="#abcdef"</text>
  <path fill="url(#g) #ff8800" d="M0 0"/>
</svg>`;
    const { occurrences } = scanSvgColors(svg);
    const summary = occurrences.map((o) => [o.raw, o.property, o.context, o.role]);
    expect(summary).toEqual([
      ['#00FF00', 'fill', 'style-element', 'fill'],
      ['rgb(0, 0, 255)', 'stroke', 'style-element', 'stroke'],
      ['#123456', 'fill', 'attribute', 'fill'],
      ['none', 'stroke', 'attribute', 'stroke'],
      ['hsl(120, 100%, 25%)', 'stroke', 'style-attribute', 'stroke'],
      ['steelblue', 'stop-color', 'attribute', 'gradient'],
      ['#333', 'fill', 'attribute', 'text'],
      ['#ff8800', 'fill', 'attribute', 'fill'],
    ]);
    for (const o of occurrences) expect(svg.slice(o.start, o.end)).toBe(o.raw);
  });

  it('extracts tab10 and neutrals from the matplotlib fixture', () => {
    const { colors, notes } = extractSvgColors(fixture('line-matplotlib'));
    const hexes = colors.map((c) => c.hex);
    expect(hexes).toEqual(
      expect.arrayContaining(['#1f77b4', '#ff7f0e', '#2ca02c', '#d62728', '#ffffff', '#000000']),
    );
    expect(colors.find((c) => c.hex === '#1f77b4')!.roles).toEqual(['stroke']);
    expect(notes).toEqual([]);
  });

  it('extracts upper-case attribute colours and CSS-block colours from the svglite fixture', () => {
    const { occurrences } = extractSvgColors(fixture('line-svglite'));
    const raws = occurrences.map((o) => o.raw);
    expect(raws).toEqual(expect.arrayContaining(['#1F77B4', '#D62728', '#EBEBEB', '#000000']));
    expect(occurrences.find((o) => o.raw === '#EBEBEB')!.context).toBe('style-element');
  });

  it('notes embedded raster images', () => {
    const { notes } = extractSvgColors('<svg><image href="data:image/png;base64,AAAA"/></svg>');
    expect(notes[0]).toMatchObject({ code: 'embedded-images', params: { count: 1 } });
  });
});

describe('SVG recolouring', () => {
  it('keeps notation and changes nothing but colour tokens', () => {
    const svg = `<svg><rect fill="#1F77B4" style="stroke: rgb(31, 119, 180); fill-opacity: 0.4"/><path stroke="#1f77b480"/></svg>`;
    const { svg: out, replaced } = recolorSvg(svg, { '#1f77b4': parseRgb('#0072B2') });
    expect(replaced).toBe(3);
    expect(out).toBe(
      `<svg><rect fill="#0072B2" style="stroke: rgb(0, 114, 178); fill-opacity: 0.4"/><path stroke="#0072b280"/></svg>`,
    );
  });

  for (const name of ['line-matplotlib', 'bar-matplotlib', 'line-svglite', 'bar-svglite']) {
    it(`${name}: fixing changes only colour tokens, and the result passes the check`, () => {
      const svg = fixture(name);
      const { occurrences, colors } = extractSvgColors(svg);
      const assignment = assignColors(colors.map((c) => ({ rgb: c.rgb, weight: c.count })));
      expect(assignment.before.verdict).toBe('fail');
      expect(assignment.after.verdict).toBe('pass');

      const { svg: fixed } = recolorSvg(svg, mappingToRgb(assignment.mapping), occurrences);
      const fixedOccs = scanSvgColors(fixed).occurrences;
      expect(fixedOccs).toHaveLength(occurrences.length);
      expect(maskColors(fixed, fixedOccs)).toBe(maskColors(svg, occurrences));

      // Re-extracting the fixed file gives the assigned colours (end-to-end check of recolouring).
      const after = extractSvgColors(fixed).colors.map((c) => c.hex);
      for (const target of Object.values(assignment.mapping)) expect(after).toContain(target.toLowerCase());
      for (const source of Object.keys(assignment.mapping)) expect(after).not.toContain(source);
    });
  }
});
