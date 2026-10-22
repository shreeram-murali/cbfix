import { PALETTES, COLORMAPS, parseRgb, sampleColormap } from '@cbfix/core';

/** True if the terminal is likely to render 24-bit colour. */
export function truecolor(): boolean {
  if (!process.stdout.isTTY) return false;
  const ct = process.env.COLORTERM ?? '';
  return ct.includes('truecolor') || ct.includes('24bit') || process.env.TERM_PROGRAM === 'iTerm.app';
}

const swatch = (rgb: [number, number, number], text = '  ') =>
  `\x1b[48;2;${rgb.map(Math.round).join(';')}m${text}\x1b[0m`;

export function palettesCommand(opts: { json?: boolean }): void {
  if (opts.json) {
    console.log(JSON.stringify({ palettes: PALETTES, colormaps: COLORMAPS }, null, 2));
    return;
  }
  const tc = truecolor();
  console.log('Categorical palettes (for lines, bars, groups):\n');
  for (const p of PALETTES) {
    const sw = tc ? p.colors.map((c) => swatch(parseRgb(c), '   ')).join(' ') : p.colors.join(' ');
    console.log(`  ${p.id.padEnd(18)} ${String(p.colors.length).padStart(2)} colours   ${sw}`);
    console.log(`  ${''.padEnd(18)} ${p.source}`);
  }
  console.log('\nColormaps (for heatmaps and colour scales):\n');
  for (const m of COLORMAPS) {
    const bar = tc
      ? Array.from({ length: 32 }, (_, i) => swatch(sampleColormap(m.id, i / 31), ' ')).join('')
      : '';
    const role = m.role === 'target' ? 'safe' : 'detected & replaced';
    console.log(`  ${m.id.padEnd(12)} ${m.kind.padEnd(10)} ${role.padEnd(20)} ${bar}`);
  }
  if (!tc) console.log('\n(Run in a truecolor terminal to see swatches.)');
}
