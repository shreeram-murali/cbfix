/**
 * Generate PDF test fixtures (no external PDF library):
 *   fixtures/pdf/paper.pdf         classic xref table
 *   fixtures/pdf/paper-objstm.pdf  same content using object streams + a cross-reference stream (PDF 1.5)
 *
 * Page 1: a vector line plot in matplotlib tab10 colours (rg/RG), black axes and text, a blue
 *   text-only "hyperlink", circle markers drawn through a Form XObject, a series in an ICCBased RGB
 *   colour space (cs/scn) and a bar in DeviceCMYK (k).
 * Page 2: embedded images — a tab10 bar chart (Flate + PNG predictor), a line chart as JPEG
 *   (DCTDecode), a jet heatmap (Flate) and a photo-like image that should be left alone.
 * Run with `npm run fixtures`.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { serialize, toBytes, dict, name, ref, type PdfObject } from '../packages/core/src/pdf/objects.ts';

const root = fileURLToPath(new URL('../fixtures/', import.meta.url));
mkdirSync(`${root}pdf`, { recursive: true });

const TAB10 = ['#1f77b4', '#ff7f0e', '#2ca02c', '#d62728'];
const rgb01 = (hex: string) =>
  [1, 3, 5].map((i) =>
    (parseInt(hex.slice(i, i + 2), 16) / 255).toFixed(4).replace(/0+$/, '').replace(/\.$/, ''),
  );

interface Obj {
  num: number;
  value: PdfObject;
  stream?: Uint8Array;
}

function lineChartContent(): string {
  const x0 = 72;
  const y0 = 420;
  const w = 450;
  const h = 260;
  const lines: string[] = [];
  lines.push('q 0 G 0.8 w');
  lines.push(`${x0} ${y0} m ${x0 + w} ${y0} l S ${x0} ${y0} m ${x0} ${y0 + h} l S`);
  lines.push('Q');
  TAB10.forEach((hex, k) => {
    const pts = Array.from({ length: 40 }, (_, i) => {
      const x = x0 + (i / 39) * w;
      const y = y0 + h / 2 + Math.sin(i / 5 + k) * (h / 2.4 - k * 10);
      return `${x.toFixed(2)} ${y.toFixed(2)}`;
    });
    if (k === 3) {
      // Series 4 uses an ICCBased RGB colour space via cs/scn.
      lines.push(
        `q /CS0 CS ${rgb01(hex).join(' ')} SCN 1.5 w ${pts[0]} m ${pts
          .slice(1)
          .map((p) => `${p} l`)
          .join(' ')} S Q`,
      );
    } else {
      lines.push(
        `q ${rgb01(hex).join(' ')} RG 1.5 w ${pts[0]} m ${pts
          .slice(1)
          .map((p) => `${p} l`)
          .join(' ')} S Q`,
      );
    }
    // Markers through a Form XObject, coloured by the parent's fill colour.
    for (let i = 0; i < 40; i += 8) {
      const [x, y] = pts[i]!.split(' ');
      lines.push(`q ${rgb01(hex).join(' ')} rg 1 0 0 1 ${x} ${y} cm /M0 Do Q`);
    }
  });
  // Legend text in black, and a blue "hyperlink" that is text only.
  lines.push('BT /F1 11 Tf 0 g 72 390 Td (Figure 1. Four series in matplotlib tab10 colours.) Tj ET');
  lines.push('BT /F1 11 Tf 0 0 1 rg 72 372 Td (https://example.org/data) Tj ET');
  // A bar in DeviceCMYK (a magenta-ish purple, like tab10 purple).
  lines.push('q 0.21 0.45 0 0.26 k 540 420 20 120 re f Q');
  return lines.join('\n') + '\n';
}

async function rawImage(path: string): Promise<{ width: number; height: number; rgb: Buffer }> {
  const { data, info } = await sharp(path).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  return { width: info.width, height: info.height, rgb: data };
}

/** PNG "Up" predictor rows (filter type 2) for an RGB image. */
function pngUpPredict(rgb: Buffer, width: number, height: number): Buffer {
  const row = width * 3;
  const out = Buffer.alloc(height * (row + 1));
  for (let y = 0; y < height; y++) {
    out[y * (row + 1)] = 2;
    for (let i = 0; i < row; i++) {
      const up = y > 0 ? rgb[(y - 1) * row + i]! : 0;
      out[y * (row + 1) + 1 + i] = (rgb[y * row + i]! - up) & 255;
    }
  }
  return out;
}

async function buildObjects(): Promise<{ objs: Obj[]; rootNum: number }> {
  const objs: Obj[] = [];
  let n = 0;
  const add = (value: PdfObject, stream?: Uint8Array): number => {
    objs.push({ num: ++n, value, stream });
    return n;
  };
  const font = add(
    dict([
      ['Type', name('Font')],
      ['Subtype', name('Type1')],
      ['BaseFont', name('Helvetica')],
    ]),
  );
  const icc = add(
    dict([
      ['N', 3],
      ['Alternate', name('DeviceRGB')],
    ]),
    toBytes('not a real profile; readers use /Alternate'),
  );
  const marker = add(
    dict([
      ['Type', name('XObject')],
      ['Subtype', name('Form')],
      ['BBox', [-3, -3, 3, 3]],
    ]),
    toBytes('0 3 m 3 0 l 0 -3 l -3 0 l h f\n'),
  );
  const content1 = add(dict([['Filter', name('FlateDecode')]]), deflateSync(toBytes(lineChartContent())));

  const bar = await rawImage(`${root}png/bar-matplotlib-72dpi.png`);
  const barImg = add(
    dict([
      ['Type', name('XObject')],
      ['Subtype', name('Image')],
      ['Width', bar.width],
      ['Height', bar.height],
      ['ColorSpace', name('DeviceRGB')],
      ['BitsPerComponent', 8],
      ['Filter', name('FlateDecode')],
      [
        'DecodeParms',
        dict([
          ['Predictor', 15],
          ['Colors', 3],
          ['BitsPerComponent', 8],
          ['Columns', bar.width],
        ]),
      ],
    ]),
    deflateSync(pngUpPredict(bar.rgb, bar.width, bar.height)),
  );
  const lineJpeg = await sharp(`${root}png/line-matplotlib-300dpi.png`)
    .resize({ width: 600 })
    .jpeg({ quality: 90 })
    .toBuffer();
  const lineMeta = await sharp(lineJpeg).metadata();
  const jpgImg = add(
    dict([
      ['Type', name('XObject')],
      ['Subtype', name('Image')],
      ['Width', lineMeta.width!],
      ['Height', lineMeta.height!],
      ['ColorSpace', name('DeviceRGB')],
      ['BitsPerComponent', 8],
      ['Filter', name('DCTDecode')],
    ]),
    lineJpeg,
  );
  const heat = await rawImage(`${root}png/heatmap-jet.png`);
  const heatImg = add(
    dict([
      ['Type', name('XObject')],
      ['Subtype', name('Image')],
      ['Width', heat.width],
      ['Height', heat.height],
      ['ColorSpace', name('DeviceRGB')],
      ['BitsPerComponent', 8],
      ['Filter', name('FlateDecode')],
    ]),
    deflateSync(heat.rgb),
  );
  const photo = await rawImage(`${root}png/photo-like.png`);
  const photoImg = add(
    dict([
      ['Type', name('XObject')],
      ['Subtype', name('Image')],
      ['Width', photo.width],
      ['Height', photo.height],
      ['ColorSpace', name('DeviceRGB')],
      ['BitsPerComponent', 8],
      ['Filter', name('FlateDecode')],
    ]),
    deflateSync(photo.rgb),
  );
  const content2 = add(
    dict([['Filter', name('FlateDecode')]]),
    deflateSync(
      toBytes(
        [
          'q 230 0 0 173 60 560 cm /Im1 Do Q',
          'q 230 0 0 173 320 560 cm /Im2 Do Q',
          'q 230 0 0 164 60 360 cm /Im3 Do Q',
          'q 200 0 0 150 320 370 cm /Im4 Do Q',
          'BT /F1 11 Tf 0 g 60 330 Td (Figure 2. Raster figures: bar chart, JPEG line chart, jet heatmap, photo.) Tj ET',
        ].join('\n'),
      ),
    ),
  );

  const pagesNum = n + 4; // page1, page2, catalog, then the Pages node
  const page1 = add(
    dict([
      ['Type', name('Page')],
      ['Parent', ref(pagesNum)],
      ['MediaBox', [0, 0, 612, 792]],
      ['Contents', ref(content1)],
      [
        'Resources',
        dict([
          ['Font', dict([['F1', ref(font)]])],
          ['XObject', dict([['M0', ref(marker)]])],
          ['ColorSpace', dict([['CS0', [name('ICCBased'), ref(icc)]]])],
        ]),
      ],
    ]),
  );
  const page2 = add(
    dict([
      ['Type', name('Page')],
      ['Parent', ref(pagesNum)],
      ['MediaBox', [0, 0, 612, 792]],
      ['Contents', ref(content2)],
      [
        'Resources',
        dict([
          ['Font', dict([['F1', ref(font)]])],
          [
            'XObject',
            dict([
              ['Im1', ref(barImg)],
              ['Im2', ref(jpgImg)],
              ['Im3', ref(heatImg)],
              ['Im4', ref(photoImg)],
            ]),
          ],
        ]),
      ],
    ]),
  );
  const rootNum = add(
    dict([
      ['Type', name('Catalog')],
      ['Pages', ref(pagesNum)],
    ]),
  );
  const pages = add(
    dict([
      ['Type', name('Pages')],
      ['Kids', [ref(page1), ref(page2)]],
      ['Count', 2],
    ]),
  );
  if (pages !== pagesNum) throw new Error('object numbering mismatch');
  return { objs, rootNum };
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

function writeClassic(objs: Obj[], rootNum: number): Uint8Array {
  const parts: Uint8Array[] = [toBytes('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n')];
  let offset = parts[0]!.length;
  const offsets: number[] = [];
  for (const o of objs) {
    offsets[o.num] = offset;
    let text: Uint8Array;
    if (o.stream) {
      const d = dict([...(o.value as { v: Map<string, PdfObject> }).v, ['Length', o.stream.length]]);
      text = concat([
        toBytes(`${o.num} 0 obj\n${serialize(d)}\nstream\n`),
        o.stream,
        toBytes('\nendstream\nendobj\n'),
      ]);
    } else text = toBytes(`${o.num} 0 obj\n${serialize(o.value)}\nendobj\n`);
    parts.push(text);
    offset += text.length;
  }
  let xref = `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objs.length; i++) xref += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  xref += `trailer\n${serialize(
    dict([
      ['Size', objs.length + 1],
      ['Root', ref(rootNum)],
    ]),
  )}\nstartxref\n${offset}\n%%EOF\n`;
  parts.push(toBytes(xref));
  return concat(parts);
}

/** Non-stream objects go into one compressed object stream; the xref is a compressed stream. */
function writeObjStm(objs: Obj[], rootNum: number): Uint8Array {
  const parts: Uint8Array[] = [toBytes('%PDF-1.5\n%\xe2\xe3\xcf\xd3\n')];
  let offset = parts[0]!.length;
  const entries = new Map<number, [number, number, number]>();
  const plain = objs.filter((o) => !o.stream);
  const streams = objs.filter((o) => o.stream);
  for (const o of streams) {
    entries.set(o.num, [1, offset, 0]);
    const d = dict([...(o.value as { v: Map<string, PdfObject> }).v, ['Length', o.stream!.length]]);
    const text = concat([
      toBytes(`${o.num} 0 obj\n${serialize(d)}\nstream\n`),
      o.stream!,
      toBytes('\nendstream\nendobj\n'),
    ]);
    parts.push(text);
    offset += text.length;
  }
  const objStmNum = objs.length + 1;
  let header = '';
  let body = '';
  plain.forEach((o, i) => {
    header += `${o.num} ${body.length} `;
    body += `${serialize(o.value)}\n`;
    entries.set(o.num, [2, objStmNum, i]);
  });
  const objStmData = deflateSync(toBytes(header + body));
  entries.set(objStmNum, [1, offset, 0]);
  const objStm = concat([
    toBytes(
      `${objStmNum} 0 obj\n${serialize(
        dict([
          ['Type', name('ObjStm')],
          ['N', plain.length],
          ['First', header.length],
          ['Filter', name('FlateDecode')],
          ['Length', objStmData.length],
        ]),
      )}\nstream\n`,
    ),
    objStmData,
    toBytes('\nendstream\nendobj\n'),
  ]);
  parts.push(objStm);
  offset += objStm.length;
  const xrefNum = objStmNum + 1;
  entries.set(xrefNum, [1, offset, 0]);
  const rows = Buffer.alloc((xrefNum + 1) * 7);
  rows[0] = 0;
  rows.writeUInt16BE(65535, 5);
  for (const [num, [t, f2, f3]] of entries) {
    rows[num * 7] = t;
    rows.writeUInt32BE(f2, num * 7 + 1);
    rows.writeUInt16BE(f3, num * 7 + 5);
  }
  // PNG Up predictor for the xref stream, as many writers do.
  const predicted = Buffer.alloc((xrefNum + 1) * 8);
  for (let r = 0; r <= xrefNum; r++) {
    predicted[r * 8] = 2;
    for (let i = 0; i < 7; i++)
      predicted[r * 8 + 1 + i] = (rows[r * 7 + i]! - (r ? rows[(r - 1) * 7 + i]! : 0)) & 255;
  }
  const xrefData = deflateSync(predicted);
  parts.push(
    toBytes(
      `${xrefNum} 0 obj\n${serialize(
        dict([
          ['Type', name('XRef')],
          ['Size', xrefNum + 1],
          ['W', [1, 4, 2]],
          ['Root', ref(rootNum)],
          ['Filter', name('FlateDecode')],
          [
            'DecodeParms',
            dict([
              ['Predictor', 12],
              ['Columns', 7],
            ]),
          ],
          ['Length', xrefData.length],
        ]),
      )}\nstream\n`,
    ),
    xrefData,
    toBytes(`\nendstream\nendobj\nstartxref\n${offset}\n%%EOF\n`),
  );
  return concat(parts);
}

const { objs, rootNum } = await buildObjects();
writeFileSync(`${root}pdf/paper.pdf`, writeClassic(objs, rootNum));
writeFileSync(`${root}pdf/paper-objstm.pdf`, writeObjStm(objs, rootNum));
console.log(`Wrote ${root}pdf/paper.pdf and paper-objstm.pdf`);
