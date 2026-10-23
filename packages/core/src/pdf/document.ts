/**
 * Minimal PDF document reader and incremental-update writer (ISO 32000-1 §7.5).
 *
 * Reads classic cross-reference tables, cross-reference streams, hybrid files and object streams,
 * with a fallback that rebuilds the table by scanning for "n g obj" when it is damaged. Changes are
 * written as an *incremental update*: the original bytes are kept as they are and only the replaced
 * objects plus a new cross-reference section are appended (§7.5.6), so nothing else in the file changes.
 *
 * Compression is platform-specific, so (de)flate is injected through PdfCodec.
 */
import {
  Lexer,
  parseObject,
  latin1,
  toBytes,
  serialize,
  dict,
  name,
  isDict,
  isName,
  isRef,
  isStream,
  dictGet,
  type PdfDict,
  type PdfObject,
  type PdfRef,
  type PdfStream,
} from './objects.ts';

export interface PdfCodec {
  /** zlib (RFC 1950) decompression; should tolerate a missing or bad checksum. */
  inflate(data: Uint8Array): Promise<Uint8Array>;
  /** zlib (RFC 1950) compression. */
  deflate(data: Uint8Array): Promise<Uint8Array>;
}

export class PdfError extends Error {}
export class PdfEncryptedError extends PdfError {}

type XrefEntry = { type: 'n'; offset: number; gen: number } | { type: 'c'; stream: number; index: number };

export interface PdfPage {
  index: number;
  ref: PdfRef;
  dict: PdfDict;
  /** Resources, including inherited ones. */
  resources: PdfDict | null;
  mediaBox: number[];
}

/** Undo PNG (Predictor ≥ 10) or TIFF (Predictor 2) prediction (ISO 32000-1 §7.4.4.4). */
export function unpredict(data: Uint8Array, parms: PdfDict | null | undefined): Uint8Array {
  const predictor = (dictGet(parms, 'Predictor') as number | undefined) ?? 1;
  if (predictor < 2) return data;
  const colors = (dictGet(parms, 'Colors') as number | undefined) ?? 1;
  const bpc = (dictGet(parms, 'BitsPerComponent') as number | undefined) ?? 8;
  const columns = (dictGet(parms, 'Columns') as number | undefined) ?? 1;
  const bpp = Math.max(1, Math.ceil((colors * bpc) / 8));
  const rowLen = Math.ceil((colors * bpc * columns) / 8);
  if (predictor === 2) {
    if (bpc !== 8) return data;
    const out = new Uint8Array(data);
    for (let r = 0; r * rowLen < out.length; r++) {
      for (let i = r * rowLen + bpp; i < Math.min(out.length, (r + 1) * rowLen); i++)
        out[i] = (out[i]! + out[i - bpp]!) & 255;
    }
    return out;
  }
  const rows = Math.floor(data.length / (rowLen + 1));
  const out = new Uint8Array(rows * rowLen);
  for (let r = 0; r < rows; r++) {
    const type = data[r * (rowLen + 1)]!;
    const src = r * (rowLen + 1) + 1;
    const dst = r * rowLen;
    for (let i = 0; i < rowLen; i++) {
      const x = data[src + i]!;
      const a = i >= bpp ? out[dst + i - bpp]! : 0;
      const b = r > 0 ? out[dst - rowLen + i]! : 0;
      const c = r > 0 && i >= bpp ? out[dst - rowLen + i - bpp]! : 0;
      let v: number;
      switch (type) {
        case 1:
          v = x + a;
          break;
        case 2:
          v = x + b;
          break;
        case 3:
          v = x + ((a + b) >> 1);
          break;
        case 4: {
          const p = a + b - c;
          const pa = Math.abs(p - a);
          const pb = Math.abs(p - b);
          const pc = Math.abs(p - c);
          v = x + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
          break;
        }
        default:
          v = x;
      }
      out[dst + i] = v & 255;
    }
  }
  return out;
}

function asciiHexDecode(data: Uint8Array): Uint8Array {
  const s = latin1(data).replace(/[^0-9a-fA-F>]/g, '');
  const end = s.indexOf('>');
  let hex = end >= 0 ? s.slice(0, end) : s;
  if (hex.length % 2) hex += '0';
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(2 * i, 2 * i + 2), 16);
  return out;
}

function ascii85Decode(data: Uint8Array): Uint8Array {
  const s = latin1(data).replace(/\s/g, '').replace(/^<~/, '');
  const end = s.indexOf('~>');
  const body = end >= 0 ? s.slice(0, end) : s;
  const out: number[] = [];
  let group: number[] = [];
  for (const ch of body) {
    if (ch === 'z' && group.length === 0) {
      out.push(0, 0, 0, 0);
      continue;
    }
    group.push(ch.charCodeAt(0) - 33);
    if (group.length === 5) {
      let v = 0;
      for (const g of group) v = v * 85 + g;
      out.push((v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255);
      group = [];
    }
  }
  if (group.length) {
    const n = group.length;
    while (group.length < 5) group.push(84);
    let v = 0;
    for (const g of group) v = v * 85 + g;
    const bytes = [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
    out.push(...bytes.slice(0, n - 1));
  }
  return new Uint8Array(out);
}

export class PdfDocument {
  readonly bytes: Uint8Array;
  readonly codec: PdfCodec;
  trailer: PdfDict = dict();
  /** Offset of the last cross-reference section. */
  startxref = 0;
  xrefKind: 'table' | 'stream' = 'table';
  /** True when the cross-reference data was damaged and rebuilt by scanning. */
  repaired = false;
  private xref = new Map<number, XrefEntry>();
  private cache = new Map<number, PdfObject>();
  private objStreams = new Map<number, Map<number, PdfObject>>();

  private constructor(bytes: Uint8Array, codec: PdfCodec) {
    this.bytes = bytes;
    this.codec = codec;
  }

  static async load(bytes: Uint8Array, codec: PdfCodec): Promise<PdfDocument> {
    if (latin1(bytes, 0, Math.min(1024, bytes.length)).indexOf('%PDF-') < 0)
      throw new PdfError('Not a PDF file');
    const doc = new PdfDocument(bytes, codec);
    try {
      await doc.readXrefChain();
      if (!doc.trailer.v.get('Root')) throw new PdfError('no /Root');
      await doc.get(doc.trailer.v.get('Root') as PdfRef);
    } catch {
      await doc.rebuildXref();
    }
    if (doc.trailer.v.get('Encrypt')) {
      throw new PdfEncryptedError(
        'This PDF is encrypted (password-protected or restricted), so it cannot be edited.',
      );
    }
    return doc;
  }

  get size(): number {
    const s = this.trailer.v.get('Size');
    const maxNum = Math.max(0, ...this.xref.keys());
    return Math.max(typeof s === 'number' ? s : 0, maxNum + 1);
  }

  // ---- cross-reference parsing ----

  private async readXrefChain(): Promise<void> {
    const tail = latin1(this.bytes, Math.max(0, this.bytes.length - 2048));
    const m = /startxref\s+(\d+)/g;
    let last: RegExpExecArray | null = null;
    let cur: RegExpExecArray | null;
    while ((cur = m.exec(tail))) last = cur;
    if (!last) throw new PdfError('no startxref');
    this.startxref = Number(last[1]);
    const seen = new Set<number>();
    let offset: number | null = this.startxref;
    let first = true;
    while (offset !== null && !seen.has(offset)) {
      seen.add(offset);
      const trailer = await this.readXrefSection(offset, first);
      if (first) this.trailer = trailer;
      first = false;
      const xrefStm = trailer.v.get('XRefStm');
      if (typeof xrefStm === 'number' && !seen.has(xrefStm)) {
        seen.add(xrefStm);
        await this.readXrefSection(xrefStm, false);
      }
      const prev = trailer.v.get('Prev');
      offset = typeof prev === 'number' ? prev : null;
    }
  }

  private setEntry(num: number, e: XrefEntry): void {
    if (!this.xref.has(num)) this.xref.set(num, e); // newer sections are read first and win
  }

  private async readXrefSection(offset: number, first: boolean): Promise<PdfDict> {
    const lx = new Lexer(this.bytes, offset);
    const tok = lx.next();
    if (tok?.k === 'kw' && tok.v === 'xref') {
      if (first) this.xrefKind = 'table';
      for (;;) {
        const t = lx.next();
        if (!t) throw new PdfError('truncated xref');
        if (t.k === 'kw' && t.v === 'trailer') break;
        if (t.k !== 'num') throw new PdfError('bad xref');
        const count = lx.next();
        if (count?.k !== 'num') throw new PdfError('bad xref');
        for (let i = 0; i < count.v; i++) {
          const o = lx.next();
          const g = lx.next();
          const kind = lx.next();
          if (o?.k !== 'num' || g?.k !== 'num' || kind?.k !== 'kw') throw new PdfError('bad xref entry');
          if (kind.v === 'n') this.setEntry(t.v + i, { type: 'n', offset: o.v, gen: g.v });
          else if (!this.xref.has(t.v + i)) this.xref.set(t.v + i, { type: 'n', offset: -1, gen: g.v });
        }
      }
      const trailer = parseObject(lx);
      if (!isDict(trailer)) throw new PdfError('bad trailer');
      return trailer;
    }
    // Cross-reference stream
    if (first) this.xrefKind = 'stream';
    const obj = this.readObjectAt(offset);
    if (!isStream(obj) || !isName(obj.dict.v.get('Type'), 'XRef')) throw new PdfError('bad xref stream');
    const data = await this.decodeStream(obj);
    if (!data) throw new PdfError('cannot decode xref stream');
    const w = (obj.dict.v.get('W') as number[]) ?? [1, 2, 1];
    const size = obj.dict.v.get('Size') as number;
    const index = (obj.dict.v.get('Index') as number[] | undefined) ?? [0, size];
    const entryLen = w[0]! + w[1]! + w[2]!;
    let p = 0;
    const field = (n: number, def: number) => {
      if (n === 0) return def;
      let v = 0;
      for (let i = 0; i < n; i++) v = v * 256 + data[p++]!;
      return v;
    };
    for (let s = 0; s < index.length; s += 2) {
      const start = index[s]!;
      const count = index[s + 1]!;
      for (let i = 0; i < count && p + entryLen <= data.length; i++) {
        const type = field(w[0]!, 1);
        const f2 = field(w[1]!, 0);
        const f3 = field(w[2]!, 0);
        if (type === 1) this.setEntry(start + i, { type: 'n', offset: f2, gen: f3 });
        else if (type === 2) this.setEntry(start + i, { type: 'c', stream: f2, index: f3 });
        else if (!this.xref.has(start + i)) this.xref.set(start + i, { type: 'n', offset: -1, gen: 0 });
      }
    }
    return obj.dict;
  }

  /** Rebuild the cross-reference table by scanning for objects (for damaged files). */
  private async rebuildXref(): Promise<void> {
    this.repaired = true;
    this.xref.clear();
    this.cache.clear();
    this.objStreams.clear();
    const text = latin1(this.bytes);
    const re = /(?:^|[\r\n\s])(\d+)\s+(\d+)\s+obj\b/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) {
      const off = m.index + (m[0].length - m[0].trimStart().length);
      this.xref.set(Number(m[1]), { type: 'n', offset: off, gen: Number(m[2]) }); // later objects win
    }
    // Objects inside object streams aren't visible to the scan: register them from each ObjStm.
    for (const [num, e] of [...this.xref]) {
      if (e.type !== 'n') continue;
      let o: PdfObject;
      try {
        o = this.readObjectAt(e.offset);
      } catch {
        continue;
      }
      if (!isStream(o) || !isName(o.dict.v.get('Type'), 'ObjStm')) continue;
      const data = await this.decodeStream(o).catch(() => null);
      if (!data) continue;
      const lx = new Lexer(data, 0);
      const n = o.dict.v.get('N') as number;
      for (let i = 0; i < n; i++) {
        const a = lx.next();
        lx.next();
        if (a?.k === 'num' && !this.xref.has(a.v)) this.xref.set(a.v, { type: 'c', stream: num, index: i });
      }
    }
    const t = text.lastIndexOf('trailer');
    let trailer: PdfDict | null = null;
    if (t >= 0) {
      const o = parseObject(new Lexer(this.bytes, t + 7));
      if (isDict(o)) trailer = o;
    }
    if (!trailer || !trailer.v.get('Root')) {
      // Look for a catalog directly.
      for (const [num, e] of this.xref) {
        if (e.type !== 'n') continue;
        const o = this.readObjectAt(e.offset);
        if (isDict(o) && isName(o.v.get('Type'), 'Catalog')) {
          trailer = dict([['Root', { t: 'ref', num, gen: e.gen }]]);
          break;
        }
      }
    }
    if (!trailer) throw new PdfError('Could not find the document catalog; the PDF may be damaged.');
    this.trailer = trailer;
    this.startxref = Math.max(0, text.lastIndexOf('startxref') >= 0 ? this.startxrefFromText(text) : 0);
    this.xrefKind = 'table';
  }

  private startxrefFromText(text: string): number {
    const m = /startxref\s+(\d+)\s*%%EOF\s*$/.exec(text);
    return m ? Number(m[1]) : 0;
  }

  // ---- objects ----

  /** Parse "n g obj … endobj" at a byte offset (streams included, data not decoded). */
  private readObjectAt(offset: number): PdfObject {
    const lx = new Lexer(this.bytes, offset);
    const n = lx.next();
    const g = lx.next();
    const kw = lx.next();
    if (n?.k !== 'num' || g?.k !== 'num' || kw?.k !== 'kw' || kw.v !== 'obj') {
      throw new PdfError(`no object at offset ${offset}`);
    }
    const obj = parseObject(lx) ?? null;
    const save = lx.pos;
    const t = lx.next();
    if (isDict(obj) && t?.k === 'kw' && t.v === 'stream') {
      let start = t.end;
      if (this.bytes[start] === 13) start++;
      if (this.bytes[start] === 10) start++;
      let len = obj.v.get('Length');
      if (isRef(len)) {
        const e = this.xref.get(len.num);
        len = e?.type === 'n' && e.offset >= 0 ? (this.readObjectAt(e.offset) as number) : undefined;
      }
      let end = typeof len === 'number' ? start + len : -1;
      const check = end >= 0 ? latin1(this.bytes, end, Math.min(this.bytes.length, end + 12)) : '';
      if (end < 0 || !/^\s*endstream/.test(check)) {
        const idx = latin1(this.bytes, start, Math.min(this.bytes.length, start + 64 * 1024 * 1024)).indexOf(
          'endstream',
        );
        end = idx >= 0 ? start + idx : this.bytes.length;
        while (end > start && (this.bytes[end - 1] === 10 || this.bytes[end - 1] === 13)) end--;
      }
      return { t: 'stream', dict: obj, data: this.bytes.subarray(start, end) };
    }
    lx.pos = save;
    return obj;
  }

  private async loadObjectStream(num: number): Promise<Map<number, PdfObject>> {
    let objs = this.objStreams.get(num);
    if (objs) return objs;
    objs = new Map();
    this.objStreams.set(num, objs);
    const stm = await this.get(num);
    if (!isStream(stm)) return objs;
    const data = await this.decodeStream(stm);
    if (!data) return objs;
    const n = stm.dict.v.get('N') as number;
    const first = stm.dict.v.get('First') as number;
    const lx = new Lexer(data, 0);
    const pairs: [number, number][] = [];
    for (let i = 0; i < n; i++) {
      const a = lx.next();
      const b = lx.next();
      if (a?.k === 'num' && b?.k === 'num') pairs.push([a.v, b.v]);
    }
    for (const [objNum, off] of pairs) {
      const o = parseObject(new Lexer(data, first + off));
      objs.set(objNum, o ?? null);
    }
    return objs;
  }

  /** Get an object by number or reference (not resolving nested references). */
  async get(r: PdfRef | number): Promise<PdfObject> {
    const num = typeof r === 'number' ? r : r.num;
    if (this.cache.has(num)) return this.cache.get(num)!;
    const e = this.xref.get(num);
    let obj: PdfObject = null;
    if (e?.type === 'n' && e.offset >= 0) obj = this.readObjectAt(e.offset);
    else if (e?.type === 'c') obj = (await this.loadObjectStream(e.stream)).get(num) ?? null;
    this.cache.set(num, obj);
    return obj;
  }

  async resolve(o: PdfObject | undefined): Promise<PdfObject> {
    let cur: PdfObject | undefined = o;
    for (let i = 0; i < 32 && isRef(cur); i++) cur = await this.get(cur);
    return cur ?? null;
  }

  async resolveDict(o: PdfObject | undefined): Promise<PdfDict | null> {
    const r = await this.resolve(o);
    if (isDict(r)) return r;
    if (isStream(r)) return r.dict;
    return null;
  }

  /**
   * Decode a stream's data through its filters. Returns null if a filter isn't supported here
   * (e.g. DCTDecode, which callers handle themselves).
   */
  async decodeStream(s: PdfStream, stopBefore?: string[]): Promise<Uint8Array | null> {
    const f = await this.resolve(s.dict.v.get('Filter'));
    const filters = (Array.isArray(f) ? f : f ? [f] : []).map((x) => (isName(x) ? x.v : ''));
    const p = await this.resolve(s.dict.v.get('DecodeParms'));
    const parmsList = Array.isArray(p) ? p : [p];
    let data = s.data;
    for (let i = 0; i < filters.length; i++) {
      const filter = filters[i]!;
      if (stopBefore?.includes(filter)) return data;
      const parms = (await this.resolveDict(parmsList[i] ?? null)) ?? null;
      switch (filter) {
        case 'FlateDecode':
        case 'Fl':
          data = unpredict(await this.codec.inflate(data), parms);
          break;
        case 'ASCIIHexDecode':
        case 'AHx':
          data = asciiHexDecode(data);
          break;
        case 'ASCII85Decode':
        case 'A85':
          data = ascii85Decode(data);
          break;
        default:
          return null;
      }
    }
    return data;
  }

  /** Filter names of a stream (resolved). */
  async filters(s: PdfStream): Promise<string[]> {
    const f = await this.resolve(s.dict.v.get('Filter'));
    return (Array.isArray(f) ? f : f ? [f] : []).map((x) => (isName(x) ? x.v : ''));
  }

  // ---- pages ----

  async pages(): Promise<PdfPage[]> {
    const root = await this.resolveDict(this.trailer.v.get('Root'));
    const out: PdfPage[] = [];
    const visit = async (
      node: PdfObject | undefined,
      inherited: { resources: PdfObject | undefined; mediaBox: PdfObject | undefined },
      seen: Set<number>,
    ) => {
      if (!isRef(node) || seen.has(node.num)) return;
      seen.add(node.num);
      const d = await this.resolveDict(node);
      if (!d) return;
      const resources = d.v.get('Resources') ?? inherited.resources;
      const mediaBox = d.v.get('MediaBox') ?? inherited.mediaBox;
      const kids = await this.resolve(d.v.get('Kids'));
      if (isName(d.v.get('Type'), 'Pages') || Array.isArray(kids)) {
        for (const k of Array.isArray(kids) ? kids : []) await visit(k, { resources, mediaBox }, seen);
      } else {
        const mb = await this.resolve(mediaBox);
        out.push({
          index: out.length,
          ref: node,
          dict: d,
          resources: await this.resolveDict(resources),
          mediaBox: Array.isArray(mb) ? (mb as number[]) : [0, 0, 612, 792],
        });
      }
    };
    await visit(root?.v.get('Pages'), { resources: undefined, mediaBox: undefined }, new Set());
    return out;
  }

  // ---- writing ----

  /**
   * Append an incremental update replacing the given objects. Streams are written with their
   * dictionary's /Length set to the data length. Returns the complete new file.
   */
  writeUpdate(objects: Map<number, PdfObject>): Uint8Array {
    if (!objects.size) return this.bytes;
    const parts: Uint8Array[] = [this.bytes];
    let offset = this.bytes.length;
    const push = (b: Uint8Array) => {
      parts.push(b);
      offset += b.length;
    };
    if (this.bytes[this.bytes.length - 1] !== 10) push(toBytes('\n'));
    const offsets = new Map<number, number>();
    const gens = new Map<number, number>();
    for (const [num, obj] of [...objects].sort((a, b) => a[0] - b[0])) {
      const gen = (() => {
        const e = this.xref.get(num);
        return e?.type === 'n' ? Math.max(0, e.gen) : 0;
      })();
      gens.set(num, gen);
      offsets.set(num, offset);
      if (isStream(obj)) {
        const d = dict([...obj.dict.v]);
        d.v.set('Length', obj.data.length);
        push(toBytes(`${num} ${gen} obj\n${serialize(d)}\nstream\n`));
        push(obj.data);
        push(toBytes('\nendstream\nendobj\n'));
      } else {
        push(toBytes(`${num} ${gen} obj\n${serialize(obj)}\nendobj\n`));
      }
    }
    const keep = (k: string) => this.trailer.v.get(k);
    const trailerEntries: [string, PdfObject][] = [];
    for (const k of ['Root', 'Info', 'ID']) {
      const v = keep(k);
      if (v !== undefined) trailerEntries.push([k, v]);
    }
    const prev = this.repaired ? null : this.startxref;
    const runs = (nums: number[]) => {
      const sorted = [...nums].sort((a, b) => a - b);
      const out: number[][] = [];
      for (const n of sorted) {
        const last = out[out.length - 1];
        if (last && n === last[last.length - 1]! + 1) last.push(n);
        else out.push([n]);
      }
      return out;
    };
    const xrefOffset = offset;
    if (this.xrefKind === 'stream' || this.repaired) {
      const xrefNum = this.size;
      // Entries: [type, field2, field3]. A repaired file has no usable previous section, so list everything.
      const entries = new Map<number, [number, number, number]>();
      if (this.repaired) {
        for (const [n, e] of this.xref) {
          if (e.type === 'n' && e.offset >= 0) entries.set(n, [1, e.offset, e.gen]);
          else if (e.type === 'c') entries.set(n, [2, e.stream, e.index]);
        }
      }
      for (const [n, off] of offsets) entries.set(n, [1, off, gens.get(n)!]);
      entries.set(xrefNum, [1, xrefOffset, 0]);
      const groups = runs([...entries.keys()]);
      const body = new Uint8Array(entries.size * 7);
      let p = 0;
      const index: number[] = [];
      for (const g of groups) {
        index.push(g[0]!, g.length);
        for (const n of g) {
          const [type, f2, f3] = entries.get(n)!;
          body[p++] = type;
          body[p++] = (f2 >>> 24) & 255;
          body[p++] = (f2 >>> 16) & 255;
          body[p++] = (f2 >>> 8) & 255;
          body[p++] = f2 & 255;
          body[p++] = (f3 >>> 8) & 255;
          body[p++] = f3 & 255;
        }
      }
      const d = dict([
        ['Type', name('XRef')],
        ['Size', xrefNum + 1],
        ['W', [1, 4, 2]],
        ['Index', index],
        ...trailerEntries,
        ...(prev !== null ? ([['Prev', prev]] as [string, PdfObject][]) : []),
        ['Length', body.length],
      ]);
      push(toBytes(`${xrefNum} 0 obj\n${serialize(d)}\nstream\n`));
      push(body);
      push(toBytes(`\nendstream\nendobj\nstartxref\n${xrefOffset}\n%%EOF\n`));
    } else {
      let text = 'xref\n0 1\n0000000000 65535 f \n';
      for (const g of runs([...offsets.keys()])) {
        text += `${g[0]} ${g.length}\n`;
        for (const n of g)
          text += `${String(offsets.get(n)).padStart(10, '0')} ${String(gens.get(n)).padStart(5, '0')} n \n`;
      }
      const trailer = dict([['Size', this.size], ...trailerEntries]);
      if (prev !== null) trailer.v.set('Prev', prev);
      text += `trailer\n${serialize(trailer)}\nstartxref\n${xrefOffset}\n%%EOF\n`;
      push(toBytes(text));
    }
    const total = parts.reduce((s, b) => s + b.length, 0);
    const out = new Uint8Array(total);
    let o = 0;
    for (const b of parts) {
      out.set(b, o);
      o += b.length;
    }
    return out;
  }
}
