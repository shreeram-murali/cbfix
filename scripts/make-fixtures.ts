/**
 * Generate synthetic test figures (PLAN.md §8) without Python:
 *   fixtures/svg/{line,bar}-{matplotlib,svglite}.svg   tab10 colours, two markup styles
 *   fixtures/png/{line,bar}-matplotlib-{72,300}dpi.png  antialiased renders with DPI metadata
 *   fixtures/png/heatmap-jet.png                        jet heatmap with a colorbar
 *   fixtures/png/fluorescence-rg.png                    red/green fluorescence overlay
 *   fixtures/png/photo-like.png                         smooth many-colour image (should be "photographic")
 * Run with `npm run fixtures`.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { sampleColormap } from '../packages/core/src/index.ts';
import { svgDensity } from '../packages/cli/src/io.ts';

const root = fileURLToPath(new URL('../fixtures/', import.meta.url));
mkdirSync(`${root}svg`, { recursive: true });
mkdirSync(`${root}png`, { recursive: true });

// matplotlib "tab10" (Vega category10)
const TAB10 = ['#1f77b4', '#ff7f0e', '#2ca02c', '#d62728', '#9467bd'];

const W = 460.8;
const H = 345.6;
const AX = { x0: 57.6, y0: 41.47, x1: 414.72, y1: 307.584 };
const sx = (x: number) => AX.x0 + (x / 10) * (AX.x1 - AX.x0);
const sy = (y: number) => AX.y1 - ((y + 1.5) / 3) * (AX.y1 - AX.y0);

function seriesPoints(k: number): [number, number][] {
  return Array.from({ length: 41 }, (_, i) => {
    const x = i / 4;
    return [x, Math.sin(x * 0.8 + k * 0.9) * (1 - k * 0.12)];
  });
}

// ---- matplotlib-style: style="fill: ...; stroke: ..." on paths ----
function lineMatplotlib(): string {
  const lines = TAB10.slice(0, 4)
    .map((c, k) => {
      const d = seriesPoints(k)
        .map(([x, y], i) => `${i ? 'L' : 'M'} ${sx(x).toFixed(3)} ${sy(y).toFixed(3)}`)
        .join(' ');
      return `   <g id="line2d_${k + 1}">
    <path d="${d}" clip-path="url(#p0)" style="fill: none; stroke: ${c}; stroke-width: 1.5; stroke-linecap: square"/>
   </g>`;
    })
    .join('\n');
  const legend = TAB10.slice(0, 4)
    .map(
      (
        c,
        k,
      ) => `    <path d="M 330 ${60 + k * 16} L 350 ${60 + k * 16}" style="fill: none; stroke: ${c}; stroke-width: 1.5; stroke-linecap: square"/>
    <text x="356" y="${64 + k * 16}" style="font-size: 10px; font-family: 'DejaVu Sans'; fill: #000000">series ${k + 1}</text>`,
    )
    .join('\n');
  const grid = [0, 2, 4, 6, 8, 10]
    .map(
      (x) =>
        `    <path d="M ${sx(x).toFixed(3)} ${AX.y1} L ${sx(x).toFixed(3)} ${AX.y0}" clip-path="url(#p0)" style="fill: none; stroke: #b0b0b0; stroke-width: 0.8; stroke-linecap: square"/>`,
    )
    .join('\n');
  return `<?xml version="1.0" encoding="utf-8" standalone="no"?>
<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN"
  "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">
<svg xmlns:xlink="http://www.w3.org/1999/xlink" width="${W}pt" height="${H}pt" viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" version="1.1">
 <metadata>
  <rdf:RDF xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:cc="http://creativecommons.org/ns#" xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
   <cc:Work>
    <dc:type rdf:resource="http://purl.org/dc/dcmitype/StillImage"/>
    <dc:creator><cc:Agent><dc:title>Matplotlib v3.9.0, https://matplotlib.org/</dc:title></cc:Agent></dc:creator>
   </cc:Work>
  </rdf:RDF>
 </metadata>
 <defs>
  <style type="text/css">*{stroke-linejoin: round; stroke-linecap: butt}</style>
 </defs>
 <g id="figure_1">
  <g id="patch_1">
   <path d="M 0 ${H} L ${W} ${H} L ${W} 0 L 0 0 z" style="fill: #ffffff"/>
  </g>
  <g id="axes_1">
   <g id="patch_2">
    <path d="M ${AX.x0} ${AX.y1} L ${AX.x1} ${AX.y1} L ${AX.x1} ${AX.y0} L ${AX.x0} ${AX.y0} z" style="fill: #ffffff"/>
   </g>
   <g id="grid">
${grid}
   </g>
${lines}
   <g id="patch_3">
    <path d="M ${AX.x0} ${AX.y1} L ${AX.x0} ${AX.y0}" style="fill: none; stroke: #000000; stroke-width: 0.8; stroke-linejoin: miter; stroke-linecap: square"/>
   </g>
   <g id="patch_4">
    <path d="M ${AX.x0} ${AX.y1} L ${AX.x1} ${AX.y1}" style="fill: none; stroke: #000000; stroke-width: 0.8; stroke-linejoin: miter; stroke-linecap: square"/>
   </g>
   <g id="text_1">
    <text x="${(AX.x0 + AX.x1) / 2}" y="${H - 8}" style="font-size: 10px; font-family: 'DejaVu Sans'; text-anchor: middle; fill: #000000">time (s)</text>
   </g>
   <g id="legend_1">
    <path d="M 324 50 L 410 50 L 410 116 L 324 116 z" style="fill: #ffffff; opacity: 0.8; stroke: #cccccc; stroke-linejoin: miter"/>
${legend}
   </g>
  </g>
 </g>
 <defs>
  <clipPath id="p0">
   <rect x="${AX.x0}" y="${AX.y0}" width="${AX.x1 - AX.x0}" height="${AX.y1 - AX.y0}"/>
  </clipPath>
 </defs>
</svg>
`;
}

function barMatplotlib(): string {
  const groups = 4;
  const bw = 12;
  const bars: string[] = [];
  for (let g = 0; g < groups; g++) {
    TAB10.forEach((c, k) => {
      const h = 40 + ((g * 37 + k * 53) % 180);
      const x = 80 + g * 85 + k * bw;
      bars.push(
        `   <g id="patch_${bars.length + 3}">
    <path d="M ${x} ${AX.y1} L ${x + bw} ${AX.y1} L ${x + bw} ${AX.y1 - h} L ${x} ${AX.y1 - h} z" clip-path="url(#p1)" style="fill: ${c}"/>
   </g>`,
      );
    });
  }
  const legend = TAB10.map(
    (
      c,
      k,
    ) => `    <path d="M 350 ${56 + k * 15} L 362 ${56 + k * 15} L 362 ${64 + k * 15} L 350 ${64 + k * 15} z" style="fill: ${c}"/>
    <text x="366" y="${64 + k * 15}" style="font-size: 10px; font-family: 'DejaVu Sans'; fill: #000000">group ${'ABCDE'[k]}</text>`,
  ).join('\n');
  return `<?xml version="1.0" encoding="utf-8" standalone="no"?>
<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN"
  "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">
<svg xmlns:xlink="http://www.w3.org/1999/xlink" width="${W}pt" height="${H}pt" viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" version="1.1">
 <defs>
  <style type="text/css">*{stroke-linejoin: round; stroke-linecap: butt}</style>
 </defs>
 <g id="figure_1">
  <g id="patch_1">
   <path d="M 0 ${H} L ${W} ${H} L ${W} 0 L 0 0 z" style="fill: #ffffff"/>
  </g>
  <g id="axes_1">
${bars.join('\n')}
   <g id="patch_spine">
    <path d="M ${AX.x0} ${AX.y1} L ${AX.x1} ${AX.y1}" style="fill: none; stroke: #000000; stroke-width: 0.8; stroke-linejoin: miter; stroke-linecap: square"/>
   </g>
   <g id="legend_1">
    <path d="M 344 48 L 412 48 L 412 128 L 344 128 z" style="fill: #ffffff; opacity: 0.8; stroke: #cccccc; stroke-linejoin: miter"/>
${legend}
   </g>
  </g>
 </g>
 <defs>
  <clipPath id="p1">
   <rect x="${AX.x0}" y="${AX.y0}" width="${AX.x1 - AX.x0}" height="${AX.y1 - AX.y0}"/>
  </clipPath>
 </defs>
</svg>
`;
}

// ---- svglite/ggplot-style: presentation attributes, single quotes, upper-case hex, CSS block ----
function lineSvglite(): string {
  const lines = TAB10.slice(0, 4)
    .map((c, k) => {
      const pts = seriesPoints(k)
        .map(([x, y]) => `${sx(x).toFixed(2)},${sy(y).toFixed(2)}`)
        .join(' ');
      return `<polyline points='${pts}' fill='none' stroke='${c.toUpperCase()}' stroke-width='1.07' clip-path='url(#cpMC4)' />`;
    })
    .join('\n');
  const legend = TAB10.slice(0, 4)
    .map(
      (
        c,
        k,
      ) => `<line x1='330' y1='${60 + k * 16}' x2='350' y2='${60 + k * 16}' stroke='${c.toUpperCase()}' stroke-width='1.07' />
<text x='356' y='${64 + k * 16}' fill='#1A1A1A' font-size='8.80px' font-family='Arial'>series ${k + 1}</text>`,
    )
    .join('\n');
  return `<?xml version='1.0' encoding='UTF-8' ?>
<svg xmlns='http://www.w3.org/2000/svg' xmlns:xlink='http://www.w3.org/1999/xlink' class='svglite' width='${W}pt' height='${H}pt' viewBox='0 0 ${W} ${H}'>
<defs>
  <style type='text/css'><![CDATA[
    .svglite line, .svglite polyline, .svglite polygon, .svglite path, .svglite rect, .svglite circle {
      fill: none;
      stroke: #000000;
      stroke-linecap: round;
      stroke-linejoin: round;
      stroke-miterlimit: 10.00;
    }
    .svglite text {
      white-space: pre;
    }
    .panel-bg { fill: #EBEBEB; }
  ]]></style>
</defs>
<rect width='100%' height='100%' fill='#FFFFFF' stroke='none' />
<defs>
  <clipPath id='cpMC4'>
    <rect x='${AX.x0}' y='${AX.y0}' width='${AX.x1 - AX.x0}' height='${AX.y1 - AX.y0}' />
  </clipPath>
</defs>
<g clip-path='url(#cpMC4)'>
<rect x='${AX.x0}' y='${AX.y0}' width='${AX.x1 - AX.x0}' height='${AX.y1 - AX.y0}' class='panel-bg' stroke='none' />
<polyline points='${AX.x0},${sy(0)} ${AX.x1},${sy(0)}' fill='none' stroke='#FFFFFF' stroke-width='1.07' />
</g>
${lines}
${legend}
<text x='${(AX.x0 + AX.x1) / 2}' y='${H - 8}' text-anchor='middle' fill='#000000' font-size='11px' font-family='Arial'>time (s)</text>
</svg>
`;
}

function barSvglite(): string {
  const bars: string[] = [];
  for (let g = 0; g < 4; g++) {
    TAB10.forEach((c, k) => {
      const h = 40 + ((g * 37 + k * 53) % 180);
      const x = 80 + g * 85 + k * 12;
      bars.push(
        `<rect x='${x}' y='${(AX.y1 - h).toFixed(2)}' width='12' height='${h}' fill='${c.toUpperCase()}' stroke='none' />`,
      );
    });
  }
  return `<?xml version='1.0' encoding='UTF-8' ?>
<svg xmlns='http://www.w3.org/2000/svg' class='svglite' width='${W}pt' height='${H}pt' viewBox='0 0 ${W} ${H}'>
<rect width='100%' height='100%' fill='#FFFFFF' stroke='none' />
<rect x='${AX.x0}' y='${AX.y0}' width='${AX.x1 - AX.x0}' height='${AX.y1 - AX.y0}' fill='#EBEBEB' stroke='none' />
${bars.join('\n')}
<line x1='${AX.x0}' y1='${AX.y1}' x2='${AX.x1}' y2='${AX.y1}' stroke='#333333' stroke-width='1.07' />
${TAB10.map((c, k) => `<rect x='350' y='${56 + k * 15}' width='12' height='8' fill='${c.toUpperCase()}' />\n<text x='366' y='${64 + k * 15}' fill='#1A1A1A' font-size='8.80px'>group ${'ABCDE'[k]}</text>`).join('\n')}
</svg>
`;
}

// ---- raster fixtures ----
function rawPng(width: number, height: number, data: Uint8ClampedArray, density: number) {
  return sharp(Buffer.from(data.buffer), { raw: { width, height, channels: 4 } })
    .removeAlpha()
    .png({ compressionLevel: 9 })
    .withMetadata({ density })
    .toBuffer();
}

function jetHeatmap(): { width: number; height: number; data: Uint8ClampedArray } {
  const width = 420;
  const height = 300;
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  const put = (x: number, y: number, rgb: number[]) => {
    const i = (y * width + x) * 4;
    data[i] = rgb[0]!;
    data[i + 1] = rgb[1]!;
    data[i + 2] = rgb[2]!;
  };
  const hm = { x0: 30, y0: 30, w: 300, h: 240 };
  for (let y = 0; y < hm.h; y++) {
    for (let x = 0; x < hm.w; x++) {
      const u = x / hm.w;
      const v = y / hm.h;
      const f =
        Math.exp(-((u - 0.3) ** 2 + (v - 0.4) ** 2) / 0.03) +
        0.7 * Math.exp(-((u - 0.7) ** 2 + (v - 0.65) ** 2) / 0.05) +
        0.15 * Math.sin(u * 12) * Math.cos(v * 9);
      const t = Math.min(1, Math.max(0, (f + 0.15) / 1.2));
      put(hm.x0 + x, hm.y0 + y, sampleColormap('jet', t).map(Math.round));
    }
  }
  const cb = { x0: 350, y0: 30, w: 20, h: 240 };
  for (let y = 0; y < cb.h; y++) {
    const rgb = sampleColormap('jet', 1 - y / (cb.h - 1)).map(Math.round);
    for (let x = 0; x < cb.w; x++) put(cb.x0 + x, cb.y0 + y, rgb);
  }
  // black frames and colorbar ticks
  const frame = (r: { x0: number; y0: number; w: number; h: number }) => {
    for (let x = r.x0 - 1; x <= r.x0 + r.w; x++) {
      put(x, r.y0 - 1, [0, 0, 0]);
      put(x, r.y0 + r.h, [0, 0, 0]);
    }
    for (let y = r.y0 - 1; y <= r.y0 + r.h; y++) {
      put(r.x0 - 1, y, [0, 0, 0]);
      put(r.x0 + r.w, y, [0, 0, 0]);
    }
  };
  frame(hm);
  frame(cb);
  for (let k = 0; k <= 4; k++) {
    const y = cb.y0 + Math.round((k * (cb.h - 1)) / 4);
    for (let x = cb.x0 + cb.w; x < cb.x0 + cb.w + 5; x++) put(x, y, [0, 0, 0]);
  }
  return { width, height, data };
}

function fluorescence(): { width: number; height: number; data: Uint8ClampedArray } {
  const width = 320;
  const height = 320;
  const data = new Uint8ClampedArray(width * height * 4);
  const blobs = (seed: number, n: number) =>
    Array.from({ length: n }, (_, i) => {
      const a = Math.sin(seed * 97.1 + i * 12.9898) * 43758.5453;
      const b = Math.sin(seed * 51.7 + i * 78.233) * 12345.6789;
      return { x: (a - Math.floor(a)) * width, y: (b - Math.floor(b)) * height, r: 10 + (i % 4) * 6 };
    });
  const red = blobs(1, 14);
  const green = blobs(2, 14);
  const field = (bs: { x: number; y: number; r: number }[], x: number, y: number) =>
    Math.min(
      1,
      bs.reduce((s, b) => s + Math.exp(-((x - b.x) ** 2 + (y - b.y) ** 2) / (2 * b.r * b.r)), 0),
    );
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      data[i] = 255 * field(red, x, y);
      data[i + 1] = 255 * field(green, x, y);
      data[i + 2] = 0;
      data[i + 3] = 255;
    }
  }
  // white scale bar
  for (let y = 296; y < 300; y++)
    for (let x = 250; x < 300; x++) data.fill(255, (y * width + x) * 4, (y * width + x) * 4 + 4);
  return { width, height, data };
}

function photoLike(): { width: number; height: number; data: Uint8ClampedArray } {
  const width = 256;
  const height = 192;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      data[i] = 128 + 120 * Math.sin(x / 17 + y / 31);
      data[i + 1] = 128 + 110 * Math.sin(x / 23 - y / 13 + 1);
      data[i + 2] = 128 + 100 * Math.cos((x + y) / 29);
      data[i + 3] = 255;
    }
  }
  return { width, height, data };
}

const svgs: Record<string, string> = {
  'line-matplotlib': lineMatplotlib(),
  'bar-matplotlib': barMatplotlib(),
  'line-svglite': lineSvglite(),
  'bar-svglite': barSvglite(),
};
for (const [name, svg] of Object.entries(svgs)) writeFileSync(`${root}svg/${name}.svg`, svg);

for (const name of ['line-matplotlib', 'bar-matplotlib']) {
  for (const dpi of [72, 300]) {
    // SVG is in pt (1/72 in), so rendering at `dpi` gives a figure of the intended print size.
    const svgBuf = Buffer.from(svgs[name]!);
    const png = await sharp(svgBuf, { density: await svgDensity(svgBuf, dpi) })
      .flatten({ background: '#ffffff' })
      .png({ compressionLevel: 9 })
      .withMetadata({ density: dpi })
      .toBuffer();
    writeFileSync(`${root}png/${name}-${dpi}dpi.png`, png);
  }
}

for (const [name, img, dpi] of [
  ['heatmap-jet', jetHeatmap(), 150],
  ['fluorescence-rg', fluorescence(), 300],
  ['photo-like', photoLike(), 72],
] as const) {
  writeFileSync(`${root}png/${name}.png`, await rawPng(img.width, img.height, img.data, dpi));
}

console.log(`Wrote fixtures to ${root}`);
