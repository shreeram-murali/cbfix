/**
 * PDF object model, tokenizer and serializer (ISO 32000-1 §7.2–7.3). Pure: works on bytes.
 *
 * Bytes are treated as Latin-1 internally so offsets in strings equal offsets in the file.
 */

export interface PdfName {
  t: 'name';
  v: string;
}
export interface PdfString {
  t: 'str';
  /** Raw bytes as a Latin-1 string. */
  v: string;
  hex: boolean;
}
export interface PdfRef {
  t: 'ref';
  num: number;
  gen: number;
}
export interface PdfDict {
  t: 'dict';
  v: Map<string, PdfObject>;
}
export interface PdfStream {
  t: 'stream';
  dict: PdfDict;
  /** Encoded stream data. */
  data: Uint8Array;
}
export type PdfObject =
  number | boolean | null | PdfName | PdfString | PdfRef | PdfDict | PdfStream | PdfObject[];

export const name = (v: string): PdfName => ({ t: 'name', v });
export const ref = (num: number, gen = 0): PdfRef => ({ t: 'ref', num, gen });
export const dict = (entries: [string, PdfObject][] = []): PdfDict => ({ t: 'dict', v: new Map(entries) });

export const isName = (o: unknown, v?: string): o is PdfName =>
  typeof o === 'object' &&
  o !== null &&
  (o as PdfName).t === 'name' &&
  (v === undefined || (o as PdfName).v === v);
export const isRef = (o: unknown): o is PdfRef =>
  typeof o === 'object' && o !== null && (o as PdfRef).t === 'ref';
export const isDict = (o: unknown): o is PdfDict =>
  typeof o === 'object' && o !== null && (o as PdfDict).t === 'dict';
export const isStream = (o: unknown): o is PdfStream =>
  typeof o === 'object' && o !== null && (o as PdfStream).t === 'stream';

export function latin1(bytes: Uint8Array, start = 0, end = bytes.length): string {
  let s = '';
  const CHUNK = 0x8000;
  for (let i = start; i < end; i += CHUNK) {
    s += String.fromCharCode(...bytes.subarray(i, Math.min(end, i + CHUNK)));
  }
  return s;
}

export function toBytes(s: string): Uint8Array {
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 255;
  return out;
}

const WS = new Set([0, 9, 10, 12, 13, 32]);
const DELIM = new Set('()<>[]{}/%'.split('').map((c) => c.charCodeAt(0)));

export type Token =
  | { k: 'num'; v: number; start: number; end: number }
  | { k: 'name'; v: string; start: number; end: number }
  | { k: 'str'; v: string; hex: boolean; start: number; end: number }
  | { k: 'punct'; v: '[' | ']' | '<<' | '>>' | '{' | '}'; start: number; end: number }
  | { k: 'kw'; v: string; start: number; end: number };

/** Tokenizer over PDF bytes (used for both file objects and content streams). */
export class Lexer {
  constructor(
    readonly bytes: Uint8Array,
    public pos = 0,
  ) {}

  skipWs(): void {
    const b = this.bytes;
    while (this.pos < b.length) {
      const c = b[this.pos]!;
      if (WS.has(c)) this.pos++;
      else if (c === 37 /* % */) {
        while (this.pos < b.length && b[this.pos] !== 10 && b[this.pos] !== 13) this.pos++;
      } else break;
    }
  }

  next(): Token | null {
    this.skipWs();
    const b = this.bytes;
    if (this.pos >= b.length) return null;
    const start = this.pos;
    const c = b[this.pos]!;
    if (c === 47 /* / */) {
      this.pos++;
      let s = '';
      while (this.pos < b.length && !WS.has(b[this.pos]!) && !DELIM.has(b[this.pos]!)) {
        const ch = b[this.pos]!;
        if (ch === 35 /* # */ && this.pos + 2 < b.length) {
          s += String.fromCharCode(parseInt(String.fromCharCode(b[this.pos + 1]!, b[this.pos + 2]!), 16));
          this.pos += 3;
        } else {
          s += String.fromCharCode(ch);
          this.pos++;
        }
      }
      return { k: 'name', v: s, start, end: this.pos };
    }
    if (c === 40 /* ( */) return this.literalString(start);
    if (c === 60 /* < */) {
      if (b[this.pos + 1] === 60) {
        this.pos += 2;
        return { k: 'punct', v: '<<', start, end: this.pos };
      }
      this.pos++;
      let hex = '';
      while (this.pos < b.length && b[this.pos] !== 62) {
        const ch = b[this.pos]!;
        if (!WS.has(ch)) hex += String.fromCharCode(ch);
        this.pos++;
      }
      this.pos++;
      if (hex.length % 2) hex += '0';
      let v = '';
      for (let i = 0; i < hex.length; i += 2) v += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16));
      return { k: 'str', v, hex: true, start, end: this.pos };
    }
    if (c === 62 /* > */ && b[this.pos + 1] === 62) {
      this.pos += 2;
      return { k: 'punct', v: '>>', start, end: this.pos };
    }
    if (c === 91 || c === 93 || c === 123 || c === 125) {
      this.pos++;
      return { k: 'punct', v: String.fromCharCode(c) as '[' | ']' | '{' | '}', start, end: this.pos };
    }
    // Regular characters: number or keyword.
    while (this.pos < b.length && !WS.has(b[this.pos]!) && !DELIM.has(b[this.pos]!)) this.pos++;
    if (this.pos === start) {
      this.pos++; // stray delimiter such as ')' or '>'
      return { k: 'kw', v: String.fromCharCode(c), start, end: this.pos };
    }
    const text = latin1(b, start, this.pos);
    if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(text)) return { k: 'num', v: Number(text), start, end: this.pos };
    return { k: 'kw', v: text, start, end: this.pos };
  }

  private literalString(start: number): Token {
    const b = this.bytes;
    this.pos++;
    let depth = 1;
    let v = '';
    while (this.pos < b.length && depth > 0) {
      const ch = b[this.pos]!;
      if (ch === 92 /* \ */) {
        const n = b[this.pos + 1]!;
        this.pos += 2;
        const esc: Record<number, string> = {
          110: '\n',
          114: '\r',
          116: '\t',
          98: '\b',
          102: '\f',
          40: '(',
          41: ')',
          92: '\\',
        };
        if (esc[n] !== undefined) v += esc[n];
        else if (n >= 48 && n <= 55) {
          let oct = String.fromCharCode(n);
          while (oct.length < 3 && b[this.pos]! >= 48 && b[this.pos]! <= 55)
            oct += String.fromCharCode(b[this.pos++]!);
          v += String.fromCharCode(parseInt(oct, 8) & 255);
        } else if (n === 13) {
          if (b[this.pos] === 10) this.pos++;
        } else if (n !== 10) v += String.fromCharCode(n);
        continue;
      }
      if (ch === 40) depth++;
      else if (ch === 41) {
        depth--;
        if (depth === 0) {
          this.pos++;
          break;
        }
      }
      v += String.fromCharCode(ch);
      this.pos++;
    }
    return { k: 'str', v, hex: false, start, end: this.pos };
  }
}

/**
 * Parse one object starting at the lexer position. `n g R` references are recognised.
 * Returns undefined at end of input. Streams are handled by the file parser, not here.
 */
export function parseObject(lx: Lexer): PdfObject | undefined {
  const tok = lx.next();
  if (!tok) return undefined;
  return parseFrom(lx, tok);
}

function parseFrom(lx: Lexer, tok: Token): PdfObject {
  switch (tok.k) {
    case 'num': {
      // Possible reference: num gen R
      const save = lx.pos;
      const t2 = lx.next();
      if (t2?.k === 'num' && Number.isInteger(tok.v) && Number.isInteger(t2.v)) {
        const t3 = lx.next();
        if (t3?.k === 'kw' && t3.v === 'R') return ref(tok.v, t2.v);
      }
      lx.pos = save;
      return tok.v;
    }
    case 'name':
      return name(tok.v);
    case 'str':
      return { t: 'str', v: tok.v, hex: tok.hex };
    case 'kw':
      if (tok.v === 'true') return true;
      if (tok.v === 'false') return false;
      return null;
    case 'punct': {
      if (tok.v === '[') {
        const arr: PdfObject[] = [];
        for (;;) {
          const t = lx.next();
          if (!t || (t.k === 'punct' && t.v === ']')) return arr;
          arr.push(parseFrom(lx, t));
        }
      }
      if (tok.v === '<<') {
        const d = dict();
        for (;;) {
          const t = lx.next();
          if (!t || (t.k === 'punct' && t.v === '>>')) return d;
          if (t.k !== 'name') continue;
          const vt = lx.next();
          if (!vt) return d;
          d.v.set(t.v, parseFrom(lx, vt));
        }
      }
      return null;
    }
  }
}

function fmtNum(n: number): string {
  if (Number.isInteger(n)) return String(n);
  return String(Number(n.toFixed(6)));
}

function nameText(v: string): string {
  let s = '/';
  for (const ch of v) {
    const c = ch.charCodeAt(0);
    s += c < 33 || c > 126 || '()<>[]{}/%#'.includes(ch) ? `#${c.toString(16).padStart(2, '0')}` : ch;
  }
  return s;
}

/** Serialize an object (not a stream body) to PDF syntax, as a Latin-1 string. */
export function serialize(o: PdfObject): string {
  if (o === null) return 'null';
  if (typeof o === 'number') return fmtNum(o);
  if (typeof o === 'boolean') return o ? 'true' : 'false';
  if (Array.isArray(o)) return `[${o.map(serialize).join(' ')}]`;
  switch (o.t) {
    case 'name':
      return nameText(o.v);
    case 'ref':
      return `${o.num} ${o.gen} R`;
    case 'str': {
      let hex = '';
      for (let i = 0; i < o.v.length; i++) hex += o.v.charCodeAt(i).toString(16).padStart(2, '0');
      return `<${hex}>`;
    }
    case 'dict':
      return `<<${[...o.v].map(([k, v]) => `${nameText(k)} ${serialize(v)}`).join(' ')}>>`;
    case 'stream':
      throw new Error('serialize: streams must be written by the file writer');
  }
}

export function dictGet(d: PdfDict | PdfStream | undefined | null, key: string): PdfObject | undefined {
  if (!d) return undefined;
  return (d.t === 'stream' ? d.dict : d).v.get(key);
}
