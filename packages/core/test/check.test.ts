import { describe, it, expect } from 'vitest';
import { checkColors, parseRgb, formatReportText, getPalette, type PairFinding } from '../src/index.ts';

const cols = (...hex: string[]) => hex.map((h) => ({ rgb: parseRgb(h) }));
// matplotlib tab10 (first four): blue, orange, green, red
const TAB10 = ['#1f77b4', '#ff7f0e', '#2ca02c', '#d62728'];

describe('checkColors', () => {
  it('flags tab10 green/red for deuteranopes and orange/green for protanopes', () => {
    const report = checkColors(cols(...TAB10));
    expect(report.verdict).toBe('fail');
    const gr = report.findings.find((f) => f.kind === 'pair' && f.a === 2 && f.b === 3) as PairFinding;
    expect(gr.level).toBe('fail');
    expect(gr.views[0]!.view).toBe('deutan');
    const og = report.findings.find((f) => f.kind === 'pair' && f.a === 1 && f.b === 2) as PairFinding;
    expect(og.views[0]).toMatchObject({ view: 'protan', level: 'fail' });
    expect(gr.message).toMatch(
      /Colour 3 \(#2ca02c\) and Colour 4 \(#d62728\) are nearly identical for .*deuteranopes/,
    );
  });

  it('passes Okabe–Ito without yellow on white', () => {
    const okabe = getPalette('okabe-ito').colors.filter((c) => c !== '#F0E442' && c !== '#000000');
    const report = checkColors(cols(...okabe));
    expect(report.findings.filter((f) => !f.advisory)).toEqual([]);
    expect(report.verdict).toBe('pass');
    expect(report.minDeltaE.deutan).toBeGreaterThan(10);
  });

  it('greyscale is advisory by default and graded in strict mode', () => {
    // Okabe orange and sky blue have almost the same luminance.
    const pair = cols('#E69F00', '#56B4E9');
    const advisory = checkColors(pair);
    expect(advisory.verdict).toBe('pass');
    const greyFinding = advisory.findings.find((f) => f.advisory)!;
    expect(greyFinding.level).toBe('info');
    expect(greyFinding.message).toMatch(/greyscale/);
    const strict = checkColors(pair, { grey: 'strict' });
    expect(strict.verdict).toBe('fail');
  });

  it('warns about low contrast against the background', () => {
    const report = checkColors(cols('#F0E442', '#0072B2'));
    const c = report.findings.find((f) => f.kind === 'contrast')!;
    expect(c.a).toBe(0);
    expect(report.verdict).toBe('warn');
    const dark = checkColors(cols('#F0E442', '#0072B2'), { background: parseRgb('#000') });
    expect(dark.findings.filter((f) => f.kind === 'contrast')).toEqual([]);
  });

  it('fails a colour that vanishes into the background', () => {
    const report = checkColors(cols('#fdfdfd', '#0072B2'));
    expect(report.findings.some((f) => f.kind === 'background' && f.level === 'fail')).toBe(true);
  });

  it('respects custom thresholds and background: null', () => {
    const report = checkColors(cols('#0072B2', '#56B4E9'), { warn: 100, fail: 1, background: null });
    expect(report.background).toBeNull();
    expect(report.verdict).toBe('warn');
  });

  it('formats a text report', () => {
    const text = formatReportText(checkColors(cols(...TAB10)), { title: 'fig.svg' });
    expect(text).toContain('Verdict: FAIL');
    expect(text).toContain('[FAIL]');
  });
});
