import { describe, it, expect } from 'vitest';
import { parseColor, formatLike, toHex, NAMED_COLORS, type ParsedColor } from '../src/index.ts';

const color = (s: string) => {
  const p = parseColor(s);
  if (!p || p.kind !== 'color') throw new Error(`expected colour for ${s}`);
  return p;
};
const rounded = (p: ParsedColor) => p.rgb.map(Math.round);

describe('parseColor', () => {
  it('parses hex in all lengths', () => {
    expect(rounded(color('#f00'))).toEqual([255, 0, 0]);
    expect(color('#f008').alpha).toBeCloseTo(0x88 / 255);
    expect(rounded(color('#1f77b4'))).toEqual([31, 119, 180]);
    expect(color('#1F77B480').alpha).toBeCloseTo(128 / 255);
    expect(parseColor('#12345')).toBeNull();
    expect(parseColor('#ggg')).toBeNull();
  });

  it('parses rgb() in legacy and modern syntax', () => {
    expect(rounded(color('rgb(31, 119, 180)'))).toEqual([31, 119, 180]);
    expect(color('rgba(31,119,180,0.5)').alpha).toBe(0.5);
    expect(rounded(color('rgb(31 119 180)'))).toEqual([31, 119, 180]);
    expect(color('rgb(31 119 180 / 25%)').alpha).toBe(0.25);
    expect(rounded(color('rgb(100%, 0%, 50%)'))).toEqual([255, 0, 128]);
    expect(rounded(color('RGB(1,2,3)'))).toEqual([1, 2, 3]);
    expect(parseColor('rgb(1, 2)')).toBeNull();
  });

  it('parses hsl()', () => {
    expect(rounded(color('hsl(120, 100%, 50%)'))).toEqual([0, 255, 0]);
    expect(rounded(color('hsl(0.5turn 100% 25%)'))).toEqual([0, 128, 128]);
    expect(color('hsla(240, 100%, 50%, .3)').alpha).toBeCloseTo(0.3);
    expect(rounded(color('hsl(3.14159rad 100% 50%)'))).toEqual([0, 255, 255]);
  });

  it('knows all 148 named colours, case-insensitively', () => {
    expect(NAMED_COLORS.size).toBe(148);
    expect(rounded(color('RebeccaPurple'))).toEqual([0x66, 0x33, 0x99]);
    expect(rounded(color('grey'))).toEqual(rounded(color('gray')));
  });

  it('recognises keywords', () => {
    expect(parseColor('none')).toMatchObject({ kind: 'keyword', keyword: 'none' });
    expect(parseColor('currentColor')).toMatchObject({ kind: 'keyword', keyword: 'currentcolor' });
    expect(parseColor('transparent')).toMatchObject({ kind: 'keyword', keyword: 'transparent' });
    expect(parseColor('url(#grad)')).toBeNull();
  });
});

describe('formatLike keeps the original notation', () => {
  const target: [number, number, number] = [0, 114, 178];
  it.each([
    ['#1f77b4', '#0072b2'],
    ['#1F77B4', '#0072B2'],
    ['#1f77b480', '#0072b280'],
    ['#abc', '#0072b2'],
    ['rgb(31, 119, 180)', 'rgb(0, 114, 178)'],
    ['rgba(31,119,180,0.5)', 'rgba(0, 114, 178, 0.5)'],
    ['rgb(31 119 180 / 50%)', 'rgb(0 114 178 / 50%)'],
    ['steelblue', '#0072b2'],
  ])('%s → %s', (input, expected) => {
    expect(formatLike(target, color(input))).toBe(expected);
  });

  it('uses short hex when the new colour allows it', () => {
    expect(formatLike([255, 0, 0], color('#abc'))).toBe('#f00');
  });

  it('writes hsl back as hsl', () => {
    const out = formatLike([255, 0, 0], color('hsl(120, 100%, 50%)'));
    expect(out).toBe('hsl(0, 100%, 50%)');
  });

  it('toHex rounds and clamps', () => {
    expect(toHex([0.4, 300, -2])).toBe('#00ff00');
  });
});
