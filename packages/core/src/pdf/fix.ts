/**
 * Recolour the figures in a PDF (PLAN.md stretch goal "PDF input").
 *
 * - Vector graphics: colour operators in page and Form XObject content streams are rewritten in
 *   place (same operator, same colour space where possible). Colours used only for text (e.g.
 *   coloured hyperlinks) and neutrals (black, white, greys) are left alone.
 * - Embedded images (8-bit RGB, Flate or JPEG): analysed with the raster pipeline; charts are
 *   recoloured, colour scales remapped, photos left alone. Rewritten images are stored losslessly
 *   (Flate), keeping their soft mask (transparency).
 * - One mapping for the whole paper, so a series has the same new colour in every figure. If the
 *   paper uses more colours than the palette can separate, each page gets its own mapping.
 * - Output is an incremental update: the original file bytes are unchanged and only the edited
 *   streams are appended.
 */
import type { RGB, RasterImage } from '../color/types.ts';
import { toHex, parseRgb } from '../color/parse.ts';
import { deltaE } from '../color/ciede2000.ts';
import {
  assignColors,
  isNeutral,
  type AssignOptions,
  type Assignment,
  type SourceColor,
} from '../assign/index.ts';
import { checkColors, type CheckReport, type Verdict } from '../check/index.ts';
import {
  analyzeRasterImage,
  planRasterFix,
  applyRasterFix,
  type RasterAnalysis,
  type RasterFixPlan,
} from '../pipeline/raster.ts';
import { anchorsFromMapping, recolorRaster } from '../recolor/raster.ts';
import { notice, type Notice } from '../notice.ts';
import { PdfDocument, type PdfCodec, type PdfPage } from './document.ts';
import { scanContent, rewriteContent, type ColourSpaceKind, type ContentScan } from './content.ts';
import {
  dict,
  isName,
  isRef,
  isStream,
  name,
  type PdfDict,
  type PdfObject,
  type PdfStream,
} from './objects.ts';

export interface PdfImageCodec extends PdfCodec {
  /** Decode JPEG bytes to RGBA (the platform's decoder: sharp, or the browser). */
  decodeJpeg(data: Uint8Array): Promise<RasterImage>;
}

interface StreamInfo {
  num: number;
  stream: PdfStream;
  content: Uint8Array;
  scan: ContentScan;
  pages: Set<number>;
}

export interface PdfImageInfo {
  num: number;
  stream: PdfStream;
  pages: Set<number>;
  width: number;
  height: number;
  image: RasterImage | null;
  /** Why the image can't be processed, if image is null. */
  skipped?: string;
  lossy: boolean;
  /** Stored as an Indexed (palette) image; rewritten as DeviceRGB. */
  indexed?: boolean;
  analysis: RasterAnalysis | null;
}

export interface PdfColour {
  hex: string;
  rgb: RGB;
  /** Number of times the colour paints shapes. */
  weight: number;
  pages: Set<number>;
  /** Used only for text (hyperlinks, coloured words): left unchanged. */
  textOnly: boolean;
}

export interface PdfAnalysis {
  doc: PdfDocument;
  pages: PdfPage[];
  streams: Map<number, StreamInfo>;
  images: Map<number, PdfImageInfo>;
  colours: Map<string, PdfColour>;
  notices: Notice[];
}

/** Skip only truly tiny images (icons, bullets). Colorbars are thin but long, so use area. */
const MIN_IMAGE_AREA = 256;

async function colourSpaceKind(doc: PdfDocument, cs: PdfObject | undefined): Promise<ColourSpaceKind> {
  const o = await doc.resolve(cs);
  if (isName(o)) {
    if (o.v === 'DeviceGray' || o.v === 'CalGray') return 'gray';
    if (o.v === 'DeviceRGB' || o.v === 'CalRGB') return 'rgb';
    if (o.v === 'DeviceCMYK') return 'cmyk';
    return 'other';
  }
  if (Array.isArray(o) && isName(o[0])) {
    const family = o[0].v;
    if (family === 'ICCBased') {
      const s = await doc.resolve(o[1]);
      const n = isStream(s) ? s.dict.v.get('N') : undefined;
      return n === 1 ? 'gray' : n === 3 ? 'rgb' : n === 4 ? 'cmyk' : 'other';
    }
    if (family === 'CalRGB') return 'rgb';
    if (family === 'CalGray') return 'gray';
  }
  return 'other';
}

export async function analyzePdf(bytes: Uint8Array, codec: PdfImageCodec): Promise<PdfAnalysis> {
  const doc = await PdfDocument.load(bytes, codec);
  const pages = await doc.pages();
  const streams = new Map<number, StreamInfo>();
  const images = new Map<number, PdfImageInfo>();
  const notices: Notice[] = [];
  let shadings = 0;
  let unsupported = 0;
  let inlineImages = 0;

  const resourceDict = async (res: PdfDict | null, key: string) => doc.resolveDict(res?.v.get(key));

  const processStream = async (num: number, resources: PdfDict | null, page: number, depth: number) => {
    const existing = streams.get(num);
    if (existing) {
      existing.pages.add(page);
      // Still walk its XObjects so images used through it are attributed to this page too.
    }
    if (depth > 12) return;
    let info = existing;
    if (!info) {
      const stream = await doc.get(num);
      if (!isStream(stream)) return;
      const content = await doc.decodeStream(stream);
      if (!content) return;
      const csRes = await resourceDict(resources, 'ColorSpace');
      const kinds = new Map<string, ColourSpaceKind>();
      if (csRes) for (const [k, v] of csRes.v) kinds.set(k, await colourSpaceKind(doc, v));
      const scan = scanContent(content, (n) => kinds.get(n) ?? 'other');
      shadings += scan.shadings;
      unsupported += scan.unsupported;
      inlineImages += scan.inlineImages;
      info = { num, stream, content, scan, pages: new Set([page]) };
      streams.set(num, info);
    }
    const xobjs = await resourceDict(resources, 'XObject');
    for (const nm of new Set(info.scan.xobjects)) {
      const r = xobjs?.v.get(nm);
      if (!isRef(r)) continue;
      const x = await doc.get(r);
      if (!isStream(x)) continue;
      const subtype = x.dict.v.get('Subtype');
      if (isName(subtype, 'Form')) {
        const formRes = (await doc.resolveDict(x.dict.v.get('Resources'))) ?? resources;
        await processStream(r.num, formRes, page, depth + 1);
      } else if (isName(subtype, 'Image')) {
        const img = images.get(r.num);
        if (img) img.pages.add(page);
        else images.set(r.num, await loadImage(doc, r.num, x, page, codec));
      }
    }
  };

  for (const page of pages) {
    const contents = await doc.resolve(page.dict.v.get('Contents'));
    const refs = Array.isArray(contents) ? contents : [page.dict.v.get('Contents')];
    for (const r of refs) if (isRef(r)) await processStream(r.num, page.resources, page.index, 0);
  }

  // Unique colours across the document.
  const colours = new Map<string, PdfColour>();
  for (const s of streams.values()) {
    for (const op of s.scan.ops) {
      const hex = toHex(op.rgb);
      let c = colours.get(hex);
      if (!c) {
        c = { hex, rgb: op.rgb.map(Math.round) as RGB, weight: 0, pages: new Set(), textOnly: true };
        colours.set(hex, c);
      }
      c.weight += op.uses.graphics;
      if (op.uses.graphics > 0) c.textOnly = false;
      for (const p of s.pages) c.pages.add(p);
    }
  }
  for (const c of colours.values()) if (c.weight === 0 && c.textOnly) c.textOnly = true;

  if (doc.repaired) {
    notices.push(
      notice(
        'pdf-repaired',
        {},
        'The PDF had a damaged cross-reference table; it was rebuilt while reading.',
      ),
    );
  }
  if (shadings) {
    notices.push(
      notice(
        'pdf-shadings',
        { count: shadings },
        `${shadings} smooth shading(s) (vector gradients) were found and left unchanged.`,
      ),
    );
  }
  if (unsupported) {
    notices.push(
      notice(
        'pdf-unsupported-colours',
        { count: unsupported },
        `${unsupported} colour setting(s) use colour spaces cbfix doesn't edit (patterns, spot colours, Lab or indexed colours) and were left unchanged.`,
      ),
    );
  }
  if (inlineImages) {
    notices.push(
      notice(
        'pdf-inline-images',
        { count: inlineImages },
        `${inlineImages} small inline image(s) were left unchanged.`,
      ),
    );
  }
  const skipped = [...images.values()].filter((i) => i.skipped);
  if (skipped.length) {
    notices.push(
      notice(
        'pdf-images-skipped',
        { count: skipped.length, reasons: [...new Set(skipped.map((i) => i.skipped!))].join('; ') },
        `${skipped.length} embedded image(s) were left unchanged (${[...new Set(skipped.map((i) => i.skipped!))].join('; ')}).`,
      ),
    );
  }
  return { doc, pages, streams, images, colours, notices };
}

/** The RGB palette of an [/Indexed base hival lookup] colour space with an RGB base, or null. */
async function indexedPalette(doc: PdfDocument, cs: PdfObject | undefined): Promise<Uint8Array | null> {
  const o = await doc.resolve(cs);
  if (!Array.isArray(o) || !isName(o[0], 'Indexed') || o.length < 4) return null;
  if ((await colourSpaceKind(doc, o[1])) !== 'rgb') return null;
  const hival = (await doc.resolve(o[2])) as number;
  const lookup = await doc.resolve(o[3]);
  let bytes: Uint8Array | null = null;
  if (isStream(lookup)) bytes = await doc.decodeStream(lookup);
  else if (lookup && typeof lookup === 'object' && !Array.isArray(lookup) && lookup.t === 'str') {
    bytes = new Uint8Array(lookup.v.length);
    for (let i = 0; i < lookup.v.length; i++) bytes[i] = lookup.v.charCodeAt(i) & 255;
  }
  if (!bytes || bytes.length < (hival + 1) * 3) return null;
  return bytes.subarray(0, (hival + 1) * 3);
}

async function loadImage(
  doc: PdfDocument,
  num: number,
  stream: PdfStream,
  page: number,
  codec: PdfImageCodec,
): Promise<PdfImageInfo> {
  const d = stream.dict.v;
  const width = (await doc.resolve(d.get('Width'))) as number;
  const height = (await doc.resolve(d.get('Height'))) as number;
  const base: PdfImageInfo = {
    num,
    stream,
    pages: new Set([page]),
    width,
    height,
    image: null,
    lossy: false,
    analysis: null,
  };
  if (d.get('ImageMask') === true) return { ...base, skipped: 'stencil masks' };
  if (width * height < MIN_IMAGE_AREA || width < 2 || height < 2)
    return { ...base, skipped: 'very small images' };
  const filters = await doc.filters(stream);
  const lastFilter = filters[filters.length - 1];
  const indexed = await indexedPalette(doc, d.get('ColorSpace'));
  if (indexed) {
    if (lastFilter === 'DCTDecode' || lastFilter === 'JPXDecode')
      return { ...base, skipped: 'unsupported image compression' };
    const bpc = (await doc.resolve(d.get('BitsPerComponent'))) as number;
    if (![1, 2, 4, 8].includes(bpc)) return { ...base, skipped: 'images that are not 8-bit' };
    const raw = await doc.decodeStream(stream);
    if (!raw) return { ...base, skipped: 'unsupported image compression (e.g. JPEG 2000)' };
    const rowBytes = Math.ceil((width * bpc) / 8);
    if (raw.length < rowBytes * height) return { ...base, skipped: 'images with truncated data' };
    const data = new Uint8ClampedArray(width * height * 4);
    const mask = (1 << bpc) - 1;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const bit = x * bpc;
        const byte = raw[y * rowBytes + (bit >> 3)]!;
        const idx = bpc === 8 ? byte : (byte >> (8 - bpc - (bit & 7))) & mask;
        const o = (y * width + x) * 4;
        const c = Math.min(idx, indexed.length / 3 - 1) * 3;
        data[o] = indexed[c]!;
        data[o + 1] = indexed[c + 1]!;
        data[o + 2] = indexed[c + 2]!;
        data[o + 3] = 255;
      }
    }
    const image = { width, height, data };
    return { ...base, image, indexed: true, analysis: analyzeRasterImage(image) };
  }
  const space = await colourSpaceKind(doc, d.get('ColorSpace'));
  if (space !== 'rgb') {
    return { ...base, skipped: space === 'gray' ? 'greyscale images' : 'images in non-RGB colour spaces' };
  }
  if (d.get('Decode') !== undefined) return { ...base, skipped: 'images with a custom decode range' };
  try {
    if (lastFilter === 'DCTDecode') {
      const jpeg = await doc.decodeStream(stream, ['DCTDecode']);
      if (!jpeg) return { ...base, skipped: 'unsupported image compression' };
      const image = await codec.decodeJpeg(jpeg);
      return { ...base, image, lossy: true, analysis: analyzeRasterImage(image, { lossy: true }) };
    }
    if ((await doc.resolve(d.get('BitsPerComponent'))) !== 8)
      return { ...base, skipped: 'images that are not 8-bit' };
    const raw = await doc.decodeStream(stream);
    if (!raw) return { ...base, skipped: 'unsupported image compression (e.g. JPEG 2000)' };
    if (raw.length < width * height * 3) return { ...base, skipped: 'images with truncated data' };
    const data = new Uint8ClampedArray(width * height * 4);
    for (let i = 0, j = 0; i < width * height; i++, j += 3) {
      data[i * 4] = raw[j]!;
      data[i * 4 + 1] = raw[j + 1]!;
      data[i * 4 + 2] = raw[j + 2]!;
      data[i * 4 + 3] = 255;
    }
    const image = { width, height, data };
    return { ...base, image, analysis: analyzeRasterImage(image) };
  } catch {
    return { ...base, skipped: 'images that could not be decoded' };
  }
}

export interface PdfFixOptions extends AssignOptions {
  /** Target colour scale for heatmap images. */
  colormap?: string;
}

export interface PdfPageReport {
  index: number;
  before: CheckReport;
  after: CheckReport;
  images: { num: number; kind: string; mode: string; colormap?: { from: string; to: string } }[];
}

export interface PdfFixPlan {
  /** One mapping for the whole document, or one per page if the paper has too many colours. */
  scope: 'document' | 'page';
  /** Mapping per page (identical objects when scope is "document"). */
  pageMappings: Record<string, string>[];
  /** The document-wide assignment (null when scope is "page"). */
  assignment: Assignment | null;
  imagePlans: Map<number, RasterFixPlan & { mapping?: Record<string, string> }>;
  pageReports: PdfPageReport[];
  verdictBefore: Verdict;
  verdictAfter: Verdict;
  notices: Notice[];
}

/** Image clusters that are just a vector colour (same figure exported twice) share its mapping. */
function aliasTo(rgb: RGB, candidates: Iterable<{ hex: string; rgb: RGB }>): string | null {
  let best: string | null = null;
  let bestD = 3;
  for (const c of candidates) {
    const d = deltaE(rgb, c.rgb);
    if (d < bestD) {
      bestD = d;
      best = c.hex;
    }
  }
  return best;
}

const worst = (vs: Verdict[]): Verdict =>
  vs.includes('fail') ? 'fail' : vs.includes('warn') ? 'warn' : 'pass';

export function planPdfFix(a: PdfAnalysis, options: PdfFixOptions = {}): PdfFixPlan {
  const notices: Notice[] = [];
  const graphicColours = [...a.colours.values()].filter((c) => !c.textOnly && c.weight > 0);
  const textOnly = [...a.colours.values()].filter((c) => c.textOnly && !isNeutral(c.rgb));
  if (textOnly.length) {
    notices.push(
      notice(
        'pdf-text-colours',
        { count: textOnly.length },
        `${textOnly.length} colour(s) used only for text (such as hyperlinks) were left unchanged.`,
      ),
    );
  }

  // Raster images: decide what each one is.
  const imageKinds = new Map<number, RasterFixPlan>();
  for (const img of a.images.values()) {
    if (!img.analysis) continue;
    imageKinds.set(img.num, planRasterFix(img.analysis, { ...options, colormap: options.colormap }));
  }

  // Sources: vector colours plus categorical image clusters that aren't aliases of a vector colour.
  const sourceMap = new Map<string, SourceColor & { pages: Set<number> }>();
  for (const c of graphicColours)
    sourceMap.set(c.hex, { rgb: c.rgb, weight: c.weight, pages: new Set(c.pages) });
  const clusterAlias = new Map<string, string>(); // cluster hex → source hex
  for (const img of a.images.values()) {
    const p = imageKinds.get(img.num);
    if (!p || p.mode !== 'categorical' || !img.analysis) continue;
    for (const cl of img.analysis.extraction.clusters) {
      // Prefer an existing source (a vector colour, or a cluster from another image).
      const alias = aliasTo(
        cl.rgb,
        [...sourceMap.values()].map((src) => ({ hex: toHex(src.rgb), rgb: src.rgb })),
      );
      if (alias) {
        clusterAlias.set(cl.hex, alias);
        for (const pg of img.pages) sourceMap.get(alias)?.pages.add(pg);
      } else {
        clusterAlias.set(cl.hex, cl.hex);
        sourceMap.set(cl.hex, {
          rgb: cl.rgb,
          weight: Math.max(1, Math.round(cl.share * 100)),
          pages: new Set(img.pages),
        });
      }
    }
  }

  const assignOpts: AssignOptions = { ...options, background: options.background ?? [255, 255, 255] };
  const allSources = [...sourceMap.values()];
  const docAssignment = assignColors(allSources, assignOpts);
  const tooMany = docAssignment.entries.some((e) => e.reason === 'unassigned');
  let scope: 'document' | 'page' = 'document';
  let pageMappings: Record<string, string>[];
  const pageAssignments: Assignment[] = [];
  if (!tooMany) {
    pageMappings = a.pages.map(() => docAssignment.mapping);
    notices.push(...docAssignment.warnings);
  } else {
    scope = 'page';
    notices.push(
      notice(
        'pdf-per-page',
        { count: allSources.filter((s) => !isNeutral(s.rgb)).length },
        `The paper uses ${allSources.filter((s) => !isNeutral(s.rgb)).length} colours in total, more than one palette can keep apart, so each page got its own mapping. The same original colour may become different colours on different pages.`,
      ),
    );
    pageMappings = a.pages.map((pg) => {
      const pageSources = allSources.filter((s) => s.pages.has(pg.index));
      const asg = assignColors(pageSources, assignOpts);
      pageAssignments[pg.index] = asg;
      for (const w of asg.warnings) if (!notices.some((n) => n.code === w.code)) notices.push(w);
      return asg.mapping;
    });
  }

  // Per-image plans with the (page) mapping applied to categorical images.
  const imagePlans: PdfFixPlan['imagePlans'] = new Map();
  for (const img of a.images.values()) {
    const p = imageKinds.get(img.num);
    if (!p) continue;
    if (p.mode === 'categorical') {
      const firstPage = Math.min(...img.pages);
      const mapping: Record<string, string> = {};
      for (const cl of img.analysis!.extraction.clusters) {
        const src = clusterAlias.get(cl.hex);
        const target = src ? pageMappings[firstPage]![src] : undefined;
        if (target) mapping[cl.hex] = target;
      }
      imagePlans.set(img.num, { ...p, mapping });
    } else {
      imagePlans.set(img.num, p);
    }
  }
  const photos = [...imageKinds.values()].filter((p) => p.mode === 'none').length;
  if (photos) {
    notices.push(
      notice(
        'pdf-photos-kept',
        { count: photos },
        `${photos} embedded image(s) look like photos, micrographs or already-safe colour scales and were left unchanged.`,
      ),
    );
  }

  // Per-page reports on the colours each page shows.
  const pageReports: PdfPageReport[] = a.pages.map((pg) => {
    const mapping = pageMappings[pg.index]!;
    const srcs = allSources.filter((s) => s.pages.has(pg.index) && !isNeutral(s.rgb));
    const checkOpts = {
      background: assignOpts.background,
      grey: options.grey,
      warn: options.warn,
      fail: options.fail,
      severity: options.severity,
    };
    const before = checkColors(
      srcs.map((s) => ({ rgb: s.rgb })),
      checkOpts,
    );
    const after = checkColors(
      srcs.map((s) => ({ rgb: mapping[toHex(s.rgb)] ? parseRgb(mapping[toHex(s.rgb)]!) : s.rgb })),
      checkOpts,
    );
    const imgs = [...a.images.values()]
      .filter((i) => i.pages.has(pg.index) && imagePlans.has(i.num))
      .map((i) => {
        const p = imagePlans.get(i.num)!;
        return {
          num: i.num,
          kind: i.analysis!.classification.kind,
          mode: p.mode,
          colormap: p.colormap ? { from: p.colormap.from, to: p.colormap.to } : undefined,
        };
      });
    return { index: pg.index, before, after, images: imgs };
  });

  const colormapVerdicts = [...imagePlans.values()]
    .filter((p) => p.colormap)
    .map((p) => [p.colormap!.before.verdict, p.colormap!.after.verdict] as const);
  return {
    scope,
    pageMappings,
    assignment: scope === 'document' ? docAssignment : null,
    imagePlans,
    pageReports,
    verdictBefore: worst([...pageReports.map((r) => r.before.verdict), ...colormapVerdicts.map((v) => v[0])]),
    verdictAfter: worst([...pageReports.map((r) => r.after.verdict), ...colormapVerdicts.map((v) => v[1])]),
    notices,
  };
}

export interface PdfFixResult {
  bytes: Uint8Array;
  changedStreams: number;
  changedImages: number;
}

export async function applyPdfFix(
  a: PdfAnalysis,
  plan: PdfFixPlan,
  onProgress?: (fraction: number) => void,
): Promise<PdfFixResult> {
  const codec = a.doc.codec;
  const updates = new Map<number, PdfObject>();
  const total = a.streams.size + a.images.size || 1;
  let done = 0;
  const tick = () => onProgress?.(++done / total);

  for (const s of a.streams.values()) {
    const mapping = plan.pageMappings[Math.min(...s.pages)]!;
    const textOnly = (hex: string) => a.colours.get(hex)?.textOnly ?? false;
    const { bytes, changed } = rewriteContent(s.content, s.scan.ops, (op) => {
      const hex = toHex(op.rgb);
      if (textOnly(hex)) return null;
      const target = mapping[hex];
      return target ? parseRgb(target) : null;
    });
    if (changed) {
      const d: PdfDict = dict(
        [...s.stream.dict.v].filter(([k]) => k !== 'Filter' && k !== 'DecodeParms' && k !== 'DL'),
      );
      d.v.set('Filter', name('FlateDecode'));
      updates.set(s.num, { t: 'stream', dict: d, data: await codec.deflate(bytes) });
    }
    tick();
  }

  let changedImages = 0;
  for (const img of a.images.values()) {
    const p = plan.imagePlans.get(img.num);
    if (!p || !img.image || !img.analysis || p.mode === 'none') {
      tick();
      continue;
    }
    const result =
      p.mode === 'categorical'
        ? recolorRaster(img.image, anchorsFromMapping(img.analysis.extraction, p.mapping ?? {}), {
            tolerance: img.analysis.extraction.params.blendTolerance,
          })
        : applyRasterFix(img.image, img.analysis, p);
    const rgba = result.image.data;
    const rgb = new Uint8Array(img.width * img.height * 3);
    for (let i = 0, j = 0; i < rgba.length; i += 4, j += 3) {
      rgb[j] = rgba[i]!;
      rgb[j + 1] = rgba[i + 1]!;
      rgb[j + 2] = rgba[i + 2]!;
    }
    const d: PdfDict = dict(
      [...img.stream.dict.v].filter(([k]) => !['Filter', 'DecodeParms', 'DL', 'Length'].includes(k)),
    );
    d.v.set('Filter', name('FlateDecode'));
    d.v.set('BitsPerComponent', 8); // ColorSpace is kept: only RGB images are rewritten…
    if (img.indexed) d.v.set('ColorSpace', name('DeviceRGB')); // …except palette images, now expanded.
    updates.set(img.num, { t: 'stream', dict: d, data: await codec.deflate(rgb) });
    changedImages++;
    tick();
  }
  const changedStreams = [...updates.keys()].filter((n) => a.streams.has(n)).length;
  return { bytes: a.doc.writeUpdate(updates), changedStreams, changedImages };
}

/** True if bytes look like a PDF file. */
export function isPdf(bytes: Uint8Array): boolean {
  return bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46; // %PDF
}
