import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { getDocument, OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';
import {
  analyzePdf,
  planPdfFix,
  applyPdfFix,
  scanContent,
  rewriteContent,
  rgbToCmyk,
  cmykToRgb,
  PdfDocument,
  PdfEncryptedError,
  toHex,
} from '../src/index.ts';
import { unpredict } from '../src/pdf/document.ts';
import { Lexer, parseObject, serialize, toBytes, dict, name } from '../src/pdf/objects.ts';
import { nodePdfCodec } from '../../cli/src/pdf-codec.ts';

const fixture = (f: string) =>
  new Uint8Array(readFileSync(new URL(`../../../fixtures/pdf/${f}`, import.meta.url)));
const enc = (s: string) => toBytes(s);

/** Colours an independent reader (pdf.js) sees when drawing each page. */
async function pdfjsColours(bytes: Uint8Array): Promise<Set<string>[]> {
  const doc = await getDocument({ data: bytes.slice(), verbosity: 0 }).promise;
  const fills = new Set([OPS.setFillRGBColor, OPS.setStrokeRGBColor]);
  const out: Set<string>[] = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const ops = await (await doc.getPage(p)).getOperatorList();
    const s = new Set<string>();
    ops.fnArray.forEach((fn, i) => {
      if (fills.has(fn)) s.add(String(ops.argsArray[i][0]));
    });
    out.push(s);
  }
  return out;
}

describe('PDF objects', () => {
  it('parses and serializes nested objects, references and strings', () => {
    const src =
      '<< /Type /Page /Kids [1 0 R 2 0 R] /N 3.5 /S (a\\(b\\)c) /H <414243> /B true /Z null /Na#20me 1 >>';
    const o = parseObject(new Lexer(enc(src)));
    expect(serialize(o!)).toBe(
      '<</Type /Page /Kids [1 0 R 2 0 R] /N 3.5 /S <6128622963> /H <414243> /B true /Z null /Na#20me 1>>',
    );
  });

  it('undoes PNG predictors', () => {
    // Two rows of 3 bytes, filter Up on the second row.
    const data = new Uint8Array([0, 10, 20, 30, 2, 1, 1, 1]);
    const out = unpredict(
      data,
      dict([
        ['Predictor', 12],
        ['Columns', 3],
      ]),
    );
    expect(Array.from(out)).toEqual([10, 20, 30, 11, 21, 31]);
  });
});

describe('content stream colours', () => {
  const content = enc(
    [
      'q 0.1216 0.4667 0.7059 RG 1 w 0 0 m 10 10 l S Q',
      '0 g BT /F1 9 Tf (hello) Tj ET',
      '0 0 1 rg BT (link) Tj ET',
      '/CS0 cs 0.8392 0.1529 0.1569 scn 0 0 5 5 re f',
      '0.21 0.45 0 0.26 k 0 0 5 5 re f',
      'BI /W 2 /H 1 /CS /RGB /BPC 8 ID \x01EI\x02rg\x03 EI',
      '/Pattern cs /P1 scn 0 0 1 1 re f',
      '/Sh1 sh',
    ].join('\n'),
  );
  const scan = scanContent(content, (n) => (n === 'CS0' ? 'rgb' : 'other'));

  it('finds colour operators with their use', () => {
    expect(
      scan.ops.map((o) => [o.op, toHex(o.rgb), o.uses.graphics > 0 ? 'g' : o.uses.text > 0 ? 't' : '-']),
    ).toEqual([
      ['RG', '#1f77b4', 'g'],
      ['g', '#000000', 't'],
      ['rg', '#0000ff', 't'],
      ['scn', '#d62728', 'g'],
      ['k', '#9568bd', 'g'],
    ]);
    expect(scan.inlineImages).toBe(1);
    expect(scan.shadings).toBe(1);
    expect(scan.unsupported).toBe(1); // the pattern
  });

  it('rewrites only the chosen operators, in their own colour space', () => {
    const { bytes, changed } = rewriteContent(content, scan.ops, (op) =>
      op.op === 'RG'
        ? [0, 114, 178]
        : op.op === 'scn'
          ? [213, 94, 0]
          : op.op === 'k'
            ? [204, 121, 167]
            : null,
    );
    expect(changed).toBe(3);
    const text = new TextDecoder('latin1').decode(bytes);
    expect(text).toContain('q 0 0.4471 0.698 RG 1 w');
    expect(text).toContain('/CS0 cs 0.8353 0.3686 0 scn');
    expect(text).toMatch(/0 0\.4069 0\.1814 0\.2 k 0 0 5 5 re f/);
    expect(text).toContain('0 0 1 rg BT (link) Tj ET');
    expect(text).toContain('ID \x01EI\x02rg\x03 EI'); // inline image data untouched
  });

  it('round-trips CMYK conversion', () => {
    for (const rgb of [
      [204, 121, 167],
      [0, 0, 0],
      [255, 255, 255],
    ] as [number, number, number][]) {
      const [c, m, y, k] = rgbToCmyk(rgb);
      cmykToRgb(c, m, y, k).forEach((v, i) => expect(v).toBeCloseTo(rgb[i]!, 6));
    }
  });
});

describe('PDF documents', () => {
  for (const file of ['paper.pdf', 'paper-objstm.pdf']) {
    it(`${file}: reads pages, streams and images`, async () => {
      const a = await analyzePdf(fixture(file), nodePdfCodec);
      expect(a.pages).toHaveLength(2);
      expect(a.images.size).toBe(4);
      const kinds = [...a.images.values()].map((i) => i.analysis?.classification.kind);
      expect(kinds).toContain('categorical');
      expect(kinds).toContain('continuous');
      expect(a.colours.get('#0000ff')?.textOnly).toBe(true);
      expect(a.colours.get('#1f77b4')?.textOnly).toBe(false);
    });

    it(`${file}: fixes the paper; original bytes are kept and pdf.js reads the result`, async () => {
      const original = fixture(file);
      const a = await analyzePdf(original, nodePdfCodec);
      const plan = planPdfFix(a);
      expect(plan.scope).toBe('document');
      expect(plan.verdictBefore).toBe('fail');
      expect(plan.verdictAfter).toBe('pass');
      // Same original colour → same new colour across vector and image figures.
      const img = [...plan.imagePlans.values()].find((p) => p.mode === 'categorical')!;
      expect(img.mapping!['#1f77b4']).toBe(plan.pageMappings[0]!['#1f77b4']);
      const r = await applyPdfFix(a, plan);
      expect(r.changedStreams).toBe(1);
      expect(r.changedImages).toBe(2);
      // Incremental update: the original file is an exact prefix of the new one.
      expect(r.bytes.subarray(0, original.length)).toEqual(original);
      const [p1] = await pdfjsColours(r.bytes);
      expect(p1).toContain('#0072b2');
      expect(p1).toContain('#d55e00'); // the ICCBased series
      expect(p1).toContain('#0000ff'); // the link stays
      expect(p1).not.toContain('#1f77b4');
      // Re-reading our own output works, and it now passes.
      const again = planPdfFix(await analyzePdf(r.bytes, nodePdfCodec));
      expect(again.verdictBefore).toBe('pass');
    });
  }

  it('refuses encrypted PDFs', async () => {
    const pdf = new TextDecoder('latin1')
      .decode(fixture('paper.pdf'))
      .replace(/trailer\n<</, 'trailer\n<</Encrypt 99 0 R ');
    await expect(PdfDocument.load(toBytes(pdf), nodePdfCodec)).rejects.toBeInstanceOf(PdfEncryptedError);
  });

  it('repairs a damaged cross-reference table', async () => {
    const text = new TextDecoder('latin1').decode(fixture('paper.pdf'));
    const broken = text.replace(/startxref\n\d+/, 'startxref\n12345');
    const a = await analyzePdf(toBytes(broken), nodePdfCodec);
    expect(a.pages).toHaveLength(2);
    expect(a.notices.map((n) => n.code)).toContain('pdf-repaired');
    const r = await applyPdfFix(a, planPdfFix(a));
    expect((await pdfjsColours(r.bytes))[0]).toContain('#0072b2');
  });

  it('writes a valid name for an xref-stream update', () => {
    expect(serialize(dict([['Type', name('XRef')]]))).toBe('<</Type /XRef>>');
  });
});
